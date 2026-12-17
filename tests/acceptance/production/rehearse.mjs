// Real or simulated model and simulated owner. Never accept a project argument here.
import { execFileSync } from 'node:child_process'
import { copyFile, readFile, realpath, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { digest } from '@dsh/server'
import assert from 'node:assert/strict'
import { bindProject } from '../../../scripts/bind-project.mjs'
import { start } from '../../../scripts/start.mjs'
import { tmpdir } from 'node:os'
import { startStandalone, checkPublishedBinding } from './standalone.mjs'
import { proof } from './proof.mjs'
import { agentModel } from '../drawing-agent.mjs'
import { connectPanel } from '../installed-panel.mjs'
import pin from '../ceiling-layout/project.json' with { type: 'json' }
const standalone = process.argv.includes('--standalone')
assert(!standalone || !process.argv.includes('--live'))
const prefix = standalone
  ? join(await realpath(tmpdir()), 'drawing-delivery-')
  : resolve('.dsh/production-test-')
const base = await realpath(
  execFileSync(
    'bash',
    [
      'tests/acceptance/production/prepare.sh',
      ...(standalone ? ['--standalone'] : []),
    ],
    {
      encoding: 'utf8',
    },
  ).trim(),
)
const source = await realpath(join(base, 'project'))
assert(base.startsWith(prefix) && source === join(base, 'project'))
console.log('Isolated rehearsal', base)
const live = process.argv.includes('--live')
if (live) process.env.CODEX_HOME ??= join(process.env.HOME, '.codex')
const trace = join(base, 'calls.jsonl')
process.env.HOME = join(base, 'isolated-home')
await mkdir(process.env.HOME)
const browser = await chromium.launch({ channel: 'chrome' })
const model = live ? null : await agentModel(base, false, false, false, true)
let app,
  data = '',
  page
try {
  const project = await bindProject(
    source,
    join('.codex/tasks', pin.task, 'runs', pin.run, 'manifest.yaml'),
    source,
    join(base, 'project.json'),
  )
  assert.equal(project.pin.version, pin.version)
  const fromSnapshot = !!process.env.DSH_REHEARSAL_SNAPSHOT
  if (fromSnapshot) {
    const receipt = JSON.parse(
      execFileSync(
        'uv',
        [
          'run',
          '--no-sync',
          'python',
          'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py',
          'check-release',
          '--project-root',
          '.',
          '--drawing-type',
          pin.drawing,
        ],
        {
          cwd: source,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            UV_OFFLINE: '1',
            PYTHONDONTWRITEBYTECODE: '1',
          },
          encoding: 'utf8',
        },
      ),
    )
    assert.equal(receipt.status, 'pass')
  }
  app = await (standalone ? startStandalone : start)({
    base,
    provider: live ? 'codex' : undefined,
    project,
    production: {
      environment: fromSnapshot
        ? join(source, '.venv')
        : resolve('.h9/verified-env'),
      assetRoot: resolve('../store-drawing-agent-project'),
    },
    stdio: 'pipe',
    trace,
    testKey: model?.env.DRAWING_TEST_KEY,
    prepare: live
      ? undefined
      : (home) =>
          copyFile(
            join(base, 'bundle-home/profiles/web/cordis.patch.yml'),
            join(home, 'profiles/web/cordis.patch.yml'),
          ),
  })
  for (const stream of [app.child.stdout, app.child.stderr])
    stream.on('data', (chunk) => (data += chunk))
  let url
  for (let i = 0; i < 450 && !url && app.child.exitCode === null; i++) {
    await wait(200)
    url = data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
  }
  assert(url)
  page = await connectPanel(browser, url, app.key, true, pin.run)
  await page.locator('[data-delivery=idle]').waitFor()
  const editor = page.locator('[contenteditable=true]:visible').first()
  await editor.fill(
    '请核对当前阶段，发起正式出图申请，等我在工作区确认后应用、终审并出图。',
  )
  await editor.press('Enter')
  if (live) {
    const stopped = page.getByRole('button', { name: '停止生成', exact: true })
    await stopped.waitFor({ timeout: 40000 })
    await Promise.race([
      stopped.waitFor({ state: 'hidden', timeout: 390000 }),
      page.locator('[data-delivery=pending]').waitFor({ timeout: 390000 }),
    ])
    assert(
      await page.locator('[data-delivery=pending]').count(),
      'Agent stopped before requesting approval',
    )
  }
  const button = page.getByRole('button', { name: '确认采用并出图' })
  await button
    .or(page.locator('[data-delivery=blocked]'))
    .or(page.getByText('DRAWING_TEST_DONE'))
    .first()
    .waitFor({ timeout: 390000 })
  assert(await button.isVisible())
  const preview = page.locator('[data-delivery=pending] img')
  assert.equal(
    digest(
      await (
        await page.request.get(await preview.evaluate((e) => e.src), {
          headers: { 'sec-fetch-site': 'same-origin' },
        })
      ).body(),
    ),
    pin.preview,
  )
  assert(
    (await page.locator('[data-delivery=pending]').textContent()).includes(
      pin.candidate.slice(0, 12),
    ),
  )
  const reject = process.argv.includes('--reject')
  assert(!reject || !live)
  await preview.evaluate((img) => img.decode())
  assert(await button.isEnabled())
  console.log(
    'Verified preview, simulating owner decision on copy',
    reject ? 'reject' : 'approve',
  )
  const post = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().includes('/drawing/confirmation'),
  )
  if (reject) await page.getByRole('button', { name: '拒绝方案' }).click()
  else await button.click()
  const response = await post
  assert.equal(response.status(), 200)
  const headers = response.request().headers()
  const replay = await page.evaluate(
    async ({ url, headers }) =>
      (
        await fetch(url, {
          method: 'POST',
          headers: Object.fromEntries(
            Object.entries(headers).filter(([k]) => k.startsWith('x-')),
          ),
        })
      ).status,
    { url: response.url(), headers },
  )
  assert.equal(replay, 409)
  if (reject) {
    await page.locator('[data-delivery=rejected]').waitFor()
    await page.getByText('DRAWING_TEST_DONE').first().waitFor()
    const rows = (await readFile(trace, 'utf8'))
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
    assert.deepEqual(
      rows.map((row) => row.name),
      ['drawing_get_run', 'drawing_request_confirmation'],
    )
    assert.equal(rows[1].result.status, 'rejected')
    assert.equal(
      digest(
        await readFile(
          join(
            source,
            '.codex/tasks',
            pin.task,
            'runs',
            pin.run,
            'manifest.yaml',
          ),
        ),
      ),
      pin.version,
    )
    console.log('Rejected once, no publish or manifest change')
  } else {
    await page.locator('[data-delivery=publishing]').waitFor({ timeout: 60000 })
    await page
      .locator('[data-delivery=completed], [data-delivery=paused]')
      .waitFor({ timeout: 1200000 })
    assert(await page.locator('[data-delivery=completed]').count())
    console.log('Delivery completed, waiting for model verification')
    if (!live)
      await page
        .getByText('DRAWING_TEST_DONE')
        .first()
        .waitFor({ timeout: 120000 })
    await page
      .getByRole('button', { name: '停止生成', exact: true })
      .waitFor({ state: 'hidden', timeout: 420000 })
    const calls = (await readFile(trace, 'utf8'))
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
    console.log(
      'DSH tools',
      calls.map((c) => c.name),
    )
    assert.deepEqual(
      calls.map((c) => c.name),
      [
        'drawing_get_run',
        'drawing_request_confirmation',
        'drawing_publish_approved',
        'drawing_get_run',
      ],
    )
    assert.equal(new Set(calls.map((c) => c.session)).size, 1)
    const [run, approval, end, after] = calls.map((c) => c.result)
    assert.equal(run.version, pin.version)
    assert.equal(approval.status, 'approved')
    assert.equal(end.status, 'completed')
    assert.equal(after.version, end.version)
    assert.equal(after.status, 'completed')
    assert.equal(after.position, 7)
    if (standalone)
      await checkPublishedBinding(base, project, calls[0].session, end.version)
    const panel = page.locator('[data-delivery=completed]')
    assert((await panel.textContent()).includes(end.receipt))
    for (const [name, hash] of [
      ['DXF', end.dxf],
      ['PNG', end.preview],
    ]) {
      const link = panel.getByText('下载 ' + name).first()
      const download = page.waitForEvent('download')
      await link.click()
      assert.equal(digest(await readFile(await (await download).path())), hash)
    }
    console.log('Verified delivery', live ? await proof(base) : end)
  }
} catch (error) {
  console.error(
    data.slice(-1100).replace(/token=[\w-]+/g, 'token=***'),
    model?.results.map((r) => r.result?.slice(0, 160)),
    await page?.locator('[data-delivery]').allTextContents(),
  )
  if (page) console.error((await page.locator('body').innerText()).slice(-1050))
  throw error
} finally {
  await browser.close()
  await app?.close()
  model?.close()
}

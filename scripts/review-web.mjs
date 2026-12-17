import { randomBytes } from 'node:crypto'
import {
  readFile,
  writeFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { digest, lockEntry } from '@dsh/server'
import { startPilot } from '@dsh/web'
import { loadTeam } from 'dsh-drawing-agents/loader'
import pin from '../configs/projects/tanshili.json' with { type: 'json' }
import {
  stageProject,
  manifest,
} from '../tests/acceptance/ceiling-layout/review-project.mjs'

import { agentModel, askDrawing } from '../tests/acceptance/drawing-agent.mjs'
const agentTest = process.argv.includes('--agent')
const live = process.argv.includes('--live')
let model
const bundle = process.argv.includes('--bundle')
const cutover = process.argv.includes('--cutover')
const offline = process.argv.includes('--offline')
const codex = offline || process.argv.includes('--codex')
const interactive = process.argv.includes('--open')
if (agentTest && (!bundle || interactive))
  throw Error('Agent tests require a temporary bundle profile')
if (live && codex) throw Error('Choose only one live provider per test')
if (live && !agentTest) throw Error('Live requires agent test mode')
if (interactive && bundle && process.env.DEEPSEEK_API_KEY)
  model = { env: { DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY } }
if (cutover && interactive) throw Error('Cutover rehearsal is test only')
if (offline && interactive) throw Error('Offline fixture is test only')
if (bundle && cutover)
  throw Error('Bundle currently supports read-only review only')
const bundleState = join(
  homedir(),
  '.local/share/dsh-ai-design/bundle/tanshili-1.128.0',
)
if (process.argv.includes('--disable-bundle')) {
  const { configureDrawingProfile } =
    await import('../tools/harness/drawing-profile.mjs')
  const unlock = lockEntry('review')
  try {
    await configureDrawingProfile(join(bundleState, 'bundle-home'), false)
    console.log('Drawing bundle disabled in the local review profile')
  } finally {
    unlock()
  }
  process.exit(0)
}
const release = interactive && lockEntry('review')
const shutdown =
  interactive &&
  new Promise((resolve) => {
    process.once('SIGINT', resolve)
    process.once('SIGTERM', resolve)
  })
const state = interactive
  ? bundle
    ? bundleState
    : join(homedir(), '.local/share/dsh-ai-design/review/tanshili-1.128.0')
  : await mkdtemp(join(tmpdir(), 'dsh-review-'))
await mkdir(state, { recursive: true, mode: 0o700 })
const tmp = await realpath(state)
const keys = []
let host, browser
const sources = []
async function start(enabled = bundle || undefined) {
  for (let i = 0; i < sources.length; i++)
    keys[i] = randomBytes(24).toString('hex')
  await writeFile(
    join(tmp, 'review/projects.json'),
    JSON.stringify(
      sources.map(({ config }, i) => ({
        ...config,
        source: resolve(pin.source),
        keyHash: digest(keys[i]),
      })),
    ),
    { mode: 0o600 },
  )
  if (codex || enabled) {
    const team = loadTeam('../store-drawing-agent-project', pin.source, pin)
    await writeFile(join(tmp, 'review/team.json'), JSON.stringify(team), {
      mode: 0o600,
    })
  }
  host = await startPilot(tmp, {
    review: true,
    codex: enabled === false ? false : codex,
    bundle: enabled,
    modelEnv: model?.env,
  })
  return host.ready
}
async function openPanel(page) {
  await page
    .getByRole('button', { name: '打开右侧边栏' })
    .click({ timeout: 90000 })
  await page.getByText('绘图工作区', { exact: true }).first().click()
}
async function open(url, disabled = false) {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 970 },
    locale: 'zh-CN',
  })
  page.setDefaultTimeout(30000)
  page.on('pageerror', (e) => console.log(e.message.slice(0, 130)))

  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.addLocatorHandler(
    page.getByText('继续', { exact: true }),
    async (b) => b.click(),
    { times: 1 },
  )
  if (!agentTest)
    await page.addLocatorHandler(
      page
        .locator('[role="presentation"]')
        .getByRole('button', { name: '关闭', exact: true })
        .last(),
      async (b) => b.click(),
      { times: 1 },
    )
  if (disabled) {
    await page
      .getByRole('button', { name: '打开右侧边栏' })
      .click({ timeout: 90000 })
    assert.equal(await page.getByText('绘图工作区', { exact: true }).count(), 0)
    assert.equal(await page.getByText('绘图编排者', { exact: true }).count(), 0)
    return page
  }
  await openPanel(page)
  if (bundle) {
    await page.getByText('绘图编排者', { exact: true }).waitFor()
    await page.getByText('新建审阅会话', { exact: true }).waitFor()
    console.log('Drawing preset and single panel mounted')
  }
  return page
}
async function newSession(page) {
  await page.getByText('新建审阅会话', { exact: true }).click()
  await page.locator('[data-session]').waitFor({ state: 'detached' })
  await openPanel(page)
}
async function bind(page, i) {
  await page.getByLabel('审阅码', { exact: true }).fill(keys[i])
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/drawing/bind',
  )
  const before = await page
    .locator('form[data-session]')
    .getAttribute('data-session')
  await page.getByText(/^连接(只读|绘图)项目$/).click()
  const result = await response
  assert.equal(result.status(), 200)
  if ((await result.json()).session !== before) {
    console.log('Opening saved session')
    await page.locator('form[data-session]').waitFor({ state: 'detached' })
    const toggle = page.getByRole('button', { name: '打开右侧边栏' })
    await toggle.or(page.locator('.drawingPilot')).first().waitFor()
    if (await toggle.isVisible()) await openPanel(page)
  }
  const board = page.locator('.drawingPilot')
  await board.getByText('流程受阻', { exact: true }).waitFor()
  assert.match(await board.innerText(), /1\.128\.0.*2 \/ 7/)
  assert.match(
    await board.innerText(),
    /TARGET_CEILING_LAYOUT_VALIDATION_BLOCKED/,
  )
  assert.equal(await board.getAttribute('data-version'), sources[i].run.version)
  assert.equal(
    await board.getAttribute('data-project'),
    sources[i].config.project,
  )
  assert(await board.getByText('解除关联').isDisabled())
  return board.getAttribute('data-session')
}
async function snapshot(page, session) {
  return page.evaluate(async (session) => {
    const res = await fetch('/drawing/refresh?session=' + session, {
      method: 'POST',
    })
    if (!res.ok) return res.status
    return res.json()
  }, session)
}
const status = (page, session, id) =>
  page.evaluate(
    async ({ session, id }) =>
      (await fetch('/drawing/file?session=' + session + '&id=' + id)).status,
    { session, id },
  )
async function test(url) {
  browser = await chromium.launch({ channel: 'chrome' })
  // Finish the shared profile's first-run setup before connecting a second owner.
  const p = await open(url)
  const q = await open(url)
  await newSession(q)
  await q.getByLabel('审阅码', { exact: true }).fill('wrong')
  await q.getByText(/^连接(只读|绘图)项目$/).click()
  if (bundle) await q.getByRole('alert').filter({ hasText: /审阅码/ }).waitFor()
  else await q.getByText('授权失败，请检查审阅码或会话').waitFor()
  const a = await bind(p, 0),
    b = await bind(q, 1)
  assert.notEqual(a, b)
  const first = await snapshot(p, a)
  const second = await snapshot(q, b)
  const { run, config } = sources[0]
  assert.deepEqual(first.run.stages, JSON.parse(JSON.stringify(run.stages)))
  assert.deepEqual(first.run.block, run.block)
  assert.deepEqual(
    first.run.files.map((f) => f.sha256),
    run.files.map((f) => f.sha256),
  )
  assert.equal(await snapshot(q, a), 403)
  assert.equal(await status(q, a, first.run.files[0].id), 403)
  assert.equal(await status(q, b, first.run.files[0].id), 403)
  console.log(
    'Disk snapshot and project isolation passed',
    run.version,
    run.files.length,
  )
  const board = p.locator('.drawingPilot')
  await board.getByText('图纸预览', { exact: true }).click()
  await p.waitForFunction(
    () => document.querySelector('.drawingPilot .sheet img')?.naturalWidth > 0,
  )
  await board.getByTitle('放大', { exact: true }).click()
  await board.getByText('125%', { exact: true }).waitFor()
  await board.getByTitle('适应窗口', { exact: true }).click()
  await board.getByText('100%', { exact: true }).waitFor()
  const link = board.getByTitle('下载成果', { exact: true })
  const id = new URL(await link.getAttribute('href'), url).searchParams.get(
    'id',
  )
  const file = first.run.files.find((f) => f.id === id)
  const download = p.waitForEvent('download')
  await link.click()
  assert.equal(
    digest(await readFile(await (await download).path())),
    file.sha256,
  )
  console.log('Preview and download passed', file.slot, file.sha256)
  const path = join(config.root, file.path)
  const original = await readFile(path)
  const tampered = Buffer.from(original)
  tampered[0] ^= 1
  const revision = async (n) =>
    p.locator('.drawingPilot[data-revision="' + n + '"]').waitFor()
  await writeFile(path, tampered)
  await revision(2)
  assert((await snapshot(p, a)).run.files.find((item) => item.id === id).issue)
  assert.equal(await status(p, a, id), 403)
  assert.equal((await snapshot(q, b)).revision, second.revision)
  await writeFile(path, original)
  await revision(3)
  assert.equal(await status(p, a, id), 200)
  const m = join(config.root, manifest)
  const old = await readFile(m)
  await writeFile(m, Buffer.concat([old, Buffer.from('\n')]))
  await board.locator('.board').waitFor({ state: 'detached' })
  await p.getByRole('alert').filter({ hasText: '已暂停预览和下载' }).waitFor()
  assert.notEqual(await status(p, a, id), 200)
  await writeFile(m, old)
  await revision(5)
  console.log('File changes, hash rejection and recovery passed')
  let receipt
  if (offline) {
    const start = board.getByText('复核当前阻塞', { exact: true })
    await start.click()
    await board.getByText('等待取消', { exact: true }).waitFor()
    await board.getByText('取消复核', { exact: true }).click()
    await board.locator('[data-review=cancelled]').waitFor()
    await start.click()
    await board.locator('[data-review=failed]').waitFor()
  }
  if (codex) {
    await board.getByText('复核当前阻塞', { exact: true }).click()
    await board.locator('[data-review=running]').waitFor()
    console.log('Delegated review from Web')
    await board
      .locator('[data-review=completed],[data-review=failed]')
      .waitFor({ timeout: 170000 })
    receipt = (await snapshot(p, a)).review
    assert.equal(receipt.status, 'completed')
    assert.deepEqual(
      receipt.verification,
      receipt.inputs.map(({ slot, sha256 }) => ({ slot, sha256 })),
    )
    assert.equal(receipt.recipient, 'project-orchestrator')
    await board.getByText(receipt.text, { exact: true }).waitFor()
    assert.equal(receipt.version, run.version)
    assert.equal(receipt.stage, run.block.stage)
    assert(
      receipt.deltas > 0 && receipt.turnId && receipt.threadId && receipt.text,
    )
    assert.equal((await snapshot(q, b)).review, null)
    console.log(
      'Review returned',
      receipt.request,
      receipt.stage,
      receipt.deltas,
      receipt.text.slice(0, 340),
    )
  }
  await newSession(p)
  await p.getByLabel('审阅码', { exact: true }).waitFor()
  assert.equal(await board.count(), 0)
  assert.equal(
    await snapshot(
      p,
      await p.locator('form[data-session]').getAttribute('data-session'),
    ),
    403,
  )
  await browser.close()
  await host.stop()
  for (const [i, source] of sources.entries()) {
    await rm(source.config.root, { recursive: true })
    await source.unchanged()
    sources[i] = await stageProject(source.config.root)
  }
  if (bundle) {
    const disabledUrl = await start(false)
    browser = await chromium.launch({ channel: 'chrome' })
    const disabled = await open(disabledUrl, true)
    const status = await disabled.evaluate(
      async () => (await fetch('/drawing/refresh', { method: 'POST' })).status,
    )
    console.log('Bundle disabled, drawing route status', status)
    assert([404, 405].includes(status))
    await browser.close()
    await host.stop()
  }
  console.log('Restarting official Web')
  const next = await start()
  browser = await chromium.launch({ channel: 'chrome' })
  const restored = await open(next)
  assert.equal(await bind(restored, 0), a)
  assert.deepEqual((await snapshot(restored, a)).run, first.run)
  if (codex) {
    assert.deepEqual((await snapshot(restored, a)).review, receipt)
    const status = await restored.evaluate(
      async ({ a, receipt }) =>
        (
          await fetch('/drawing/review?session=' + a, {
            method: 'POST',
            headers: {
              'x-request-id': receipt.request,
              'x-input-version': receipt.version,
            },
          })
        ).status,
      { a, receipt },
    )
    assert.equal(status, 200)
    assert.deepEqual((await snapshot(restored, a)).review, receipt)
    if (offline) {
      const calls = (await readFile(join(tmp, 'bin/calls'), 'utf8'))
        .trim()
        .split('\n')
      assert.equal(calls.filter((c) => c === 'turn').length, 3)
      assert.equal(calls.filter((c) => c === 'interrupt').length, 2)
      assert.equal(calls.filter((c) => c === 'declined').length, 1)
      console.log(
        'Offline Web: cancellation, denied file change and unique dispatch passed',
      )
    }
    console.log('Completed handoff restored without replay')
  }
  console.log('Session switch and restart passed')
  return { session: a, run: first.run, project: first.project }
}
try {
  if (offline) {
    const bin = join(tmp, 'bin')
    await mkdir(bin)
    await writeFile(
      join(bin, 'codex'),
      await readFile(
        new URL('../tests/fixtures/review-codex.cjs', import.meta.url),
      ),
      { mode: 0o700 },
    )
    if (agentTest) await writeFile(join(bin, 'delegate'), '')
    process.env.PATH = bin + ':' + process.env.PATH
    process.env.CODEX_HOME = join(tmp, 'offline')
  }
  await mkdir(join(tmp, 'work'), { recursive: true })
  await mkdir(join(tmp, 'review'), { recursive: true })
  for (const label of interactive ? ['A'] : ['A', 'B'])
    sources.push(await stageProject(join(tmp, label)))
  const audit =
    cutover && (await import('../tests/acceptance/cutover/legacy.mjs'))
  const before = cutover && (await audit.legacy(sources[0]))
  const trace = join(tmp, 'tool-events.jsonl')
  if (agentTest) {
    model = await agentModel(tmp, live, codex)
    model.env.DSH_DRAWING_TEST_TRACE = trace
  }
  const url = await start()
  if (agentTest) {
    browser = await chromium.launch({ channel: 'chrome' })
    const page = await open(url)
    if (!live && !codex) {
      await page.getByText('绘图编排者', { exact: true }).click()
      for (const label of [
        '参考图学习',
        '目标空间适配',
        '方案生成',
        '独立审查',
        '出图交付',
      ]) {
        await page.getByText(label, { exact: true }).waitFor({ timeout: 10000 })
      }
      await page.keyboard.press('Escape')
      console.log('All six drawing presets visible')
    }
    const session = await bind(page, 0)
    console.log('Session', session)
    const baseline = await snapshot(page, session)
    const review = await askDrawing(page, live, model, codex)
    const panel = (await snapshot(page, session)).review
    if (codex) {
      assert.equal(panel.request, review.request)
      assert.equal(panel.threadId, review.threadId)
      assert.equal(panel.text, review.opinion)
      assert(panel.deltas > 0)
      assert.equal(panel.origin, 'agent')
      await page.locator('[data-review=completed]').waitFor()
    }
    assert.deepEqual((await snapshot(page, session)).run, baseline.run)
    const events = (await readFile(trace, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    console.log('Tool events', events)
    assert(
      events.every(
        (e) => e.session === session && e.result.version === pin.version,
      ),
    )
    assert.equal(events[0].name, 'drawing_get_run')
    if (!codex)
      assert(
        events.some(
          (e) =>
            e.name === 'drawing_inspect_recovery' &&
            e.result.retry_ready === false,
        ),
      )
    if (!live) {
      await browser.close()
      await host.stop()
      const next = await start()
      browser = await chromium.launch({ channel: 'chrome' })
      const restored = await open(next)
      assert.equal(await bind(restored, 0), session)
      await restored
        .getByText('DRAWING_TEST_DONE', { exact: true })
        .first()
        .waitFor()
      if (codex) {
        assert.deepEqual((await snapshot(restored, session)).review, panel)
        if (offline)
          assert.equal(await readFile(join(tmp, 'bin/calls'), 'utf8'), 'turn\n')
      }
      console.log('Tool conversation restored')
    }
  } else if (interactive) {
    console.log(
      '官方 Web',
      url,
      '\n打开右侧栏的绘图工作区，输入审阅码',
      keys[0],
    )
    await Promise.race([shutdown, host.exited])
  } else {
    const official = await test(url)
    if (cutover) {
      assert.deepEqual(audit.inventory(official.run), before.run)
      assert.equal(official.project, before.project)
      assert(!before.history.some((chat) => chat.id === official.session))
      await browser.close()
      browser = undefined
      await host.stop()
      await host.exited
      host = undefined
      assert.deepEqual(await audit.legacy(sources[0]), before)
      console.log(
        'Read-only rollback passed. Production cutover BLOCKED',
        before.run.block,
      )
    }
  }
} finally {
  model?.close?.()
  await browser?.close()
  await host?.stop()
  if (!interactive) await rm(tmp, { recursive: true, force: true })
  else
    for (const source of sources)
      await rm(source.config.root, { recursive: true, force: true })
  for (const source of sources)
    console.log('Unchanged source files', await source.unchanged())
  if (release) release()
}

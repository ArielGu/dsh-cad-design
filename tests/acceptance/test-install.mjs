import { connectPanel } from './installed-panel.mjs'
import { project as createSandbox } from '../fixtures/drawing-project.mjs'
import { unpack } from './kit.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import {
  cp,
  readFile,
  writeFile,
  mkdir,
  realpath,
  rm,
  mkdtemp,
  readdir,
  lstat,
  chmod,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { workspaceConfig } from '../../bundles/dsh-ai-design/src/runtime/catalog.ts'
import current from '../../deployment/current.json' with { type: 'json' }
import previous from '../../deployment/previous.json' with { type: 'json' }
import recovery from '../../configs/projects/tanshili.json' with { type: 'json' }

const root = await realpath(await mkdtemp(join(tmpdir(), 'drawing-release-')))
const dest = join(root, 'home/profiles/web/node_modules/dsh-ai-design')
const bin = join(root, 'bin')
const env = {
  HOME: root,
  TMPDIR: tmpdir(),
  LANG: 'en_US.UTF-8',
  LC_ALL: 'C',
  PATH:
    bin +
    ':' +
    process.env.PATH.split(':')
      .filter((p) => p.startsWith('/') && !p.startsWith(process.cwd()))
      .join(':'),
}
const options = { env, cwd: root, encoding: 'utf8', stdio: 'pipe' }
const run = (...args) =>
  execFileSync(process.execPath, ['manage.mjs', ...args], options)
const status = () => JSON.parse(run('status'))
const { project, workspace } = await workspaceConfig()
const pins = workspace.pins.slice(0, 2)
assert.equal(pins.length, 2)
const sandbox = await createSandbox()
let candidate
function checkLedger(step) {
  return execFileSync(
    process.execPath,
    [
      'installed-history.mjs',
      JSON.stringify({ root: sandbox.root, pin: sandbox.pin, step, candidate }),
    ],
    { ...options, timeout: 90000 },
  ).trim()
}
const histories = new Map()
let bindings
const receipts = new Map()
async function install(alias) {
  const release = alias === 'current' ? current : previous
  run('install', alias)
  const info = status()
  assert.equal(info.sha256, release.sha256)
  assert.equal('dsh-ai-design-' + info.version + '.tgz', release.file)
  if (receipts.has(alias)) assert.deepEqual(info, receipts.get(alias))
  receipts.set(alias, info)
  for (const f of await readdir(dest, { recursive: true })) {
    const path = join(dest, f)
    const stat = await lstat(path)
    assert(!stat.isSymbolicLink())
    if (stat.isFile()) {
      const text = await readFile(path, 'utf8')
      assert(!text.includes(process.cwd()) && !text.includes('workspace:*'))
    }
  }
  console.log('Verified', info.version, info.sha256)
  // New Node process for each version. Never reuse the previous executor module cache.
  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
 import {inspectRecovery} from './home/profiles/web/node_modules/dsh-ai-design/executor.mjs'
 const {audit,inputs,knowledgeCount}=await inspectRecovery(process.argv[1],JSON.parse(process.argv[2]))
 console.log(JSON.stringify([audit.stage,audit.retry_ready,inputs[0].revision,knowledgeCount]))
 `,
      resolve(recovery.source),
      JSON.stringify(recovery),
    ],
    { ...options, timeout: 90000 },
  )
  assert.deepEqual(JSON.parse(output), [
    'design_target_ceiling',
    false,
    'v002',
    10,
  ])
  console.log('Installed Python recovery verified')
}
async function boot(writeIndex) {
  const proc = spawn(
    process.execPath,
    ['manage.mjs', 'start', '--workspace', 'workspace.json', '--production'],
    options,
  )
  const done = once(proc, 'exit')
  let data = '',
    browser
  try {
    const url = await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('Startup timeout')), 90000)
      const read = (chunk) => {
        data += chunk
        const m = data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+(?=\s)/)
        if (m) {
          clearTimeout(timer)
          ok(m[0])
        }
      }
      proc.stdout.on('data', read)
      proc.stderr.on('data', read)
      done.then(() => {
        clearTimeout(timer)
        fail(Error('Host exited before ready'))
      })
    })
    const key = data.match(/审阅码 (\w+)/)[1]
    assert.throws(() => run('uninstall'), /database is locked/)
    browser = await chromium.launch({ channel: 'chrome' })
    for (const [i, pin] of pins.entries()) {
      const page = await connectPanel(
        browser,
        url,
        key,
        true,
        pin.run,
        (tasks) => {
          assert.equal(tasks.length, 2)
          assert.notEqual(tasks[0].session, tasks[1].session)
          bindings ??= tasks
          assert.deepEqual(tasks, bindings)
        },
      )
      const panel = page.locator('.drawingPilot')
      await panel.waitFor()
      const session = bindings.find((t) => t.run === pin.run).session
      assert.equal(await panel.getAttribute('data-session'), session)
      assert.equal(await panel.getAttribute('data-version'), pin.version)
      const snap = await page.evaluate(
        async (id) =>
          (
            await fetch('/drawing/refresh?session=' + encodeURIComponent(id), {
              method: 'POST',
            })
          ).json(),
        session,
      )
      assert.equal(snap.run.id, pin.run)
      assert.equal(snap.workspace, workspace.name)
      assert.equal(snap.session, session)
      for (const [owner, text] of histories) {
        const message = page.getByText(text, { exact: true })
        if (owner === session) {
          await message.first().waitFor()
          await page.getByText('读取完成', { exact: true }).first().waitFor()
          assert.equal(await message.count(), 1)
        } else assert.equal(await message.count(), 0)
      }
      if (i === writeIndex) {
        const marker = '只读核对任务历史 ' + session
        const editor = page.locator('[contenteditable=true]:visible').first()
        await editor.fill(marker)
        await editor.press('Enter')
        await page
          .getByText('读取完成', { exact: true })
          .first()
          .waitFor({ timeout: 60000 })
        histories.set(session, marker)
      }
      await page.close()
    }
    console.log(
      'Sessions, bindings and isolated chat history verified',
      histories.size,
    )
  } catch (error) {
    console.error(
      data.slice(-600).replace(/(?:审阅码 |token=)[\w-]+/g, 'token=***'),
    )
    throw error
  } finally {
    await browser?.close()
    proc.kill('SIGTERM')
    assert.equal((await done)[0], 0)
  }
}
try {
  await unpack(root)
  await cp(
    'tests/fixtures/installed-history.mjs',
    join(root, 'installed-history.mjs'),
  )
  await mkdir(bin)
  await cp('tests/fixtures/idle-codex.cjs', join(bin, 'codex'))
  await chmod(join(bin, 'codex'), 0o700)
  await writeFile(join(bin, 'read-only'), '')
  const source = join(root, 'project')
  await mkdir(source)
  for (const path of [
    '.codex',
    'domain_skill_packs',
    'core_skills',
    'knowledge_base',
    'agents',
  ])
    await cp(join(project.source, path), join(source, path), {
      recursive: true,
    })
  const runs = []
  for (const [i, pin] of pins.entries()) {
    runs.push(i + '.json')
    await writeFile(
      join(root, runs[i]),
      JSON.stringify({ source: './project', pin }),
    )
  }
  await writeFile(
    join(root, 'workspace.json'),
    JSON.stringify({ name: workspace.name, runs }),
  )
  await install('previous')
  candidate = checkLedger('generate')
  assert.match(candidate, /^[a-f0-9]{64}$/)
  await sandbox.observe(candidate)
  await boot(0)
  assert.throws(
    () => run('install', current.file, '0'.repeat(64)),
    /Unexpected archive digest/,
  )
  assert.deepEqual(status(), receipts.get('previous'))
  await install('current')
  checkLedger('approve')
  await boot(1)
  await install('previous')
  checkLedger('restore')
  await boot()
  run('uninstall')
  await assert.rejects(lstat(dest), { code: 'ENOENT' })
  assert.throws(() => status(), /Bundle not installed/)
  await install('current')
  checkLedger('restore')
  await boot()
  await writeFile(join(dest, 'client.js'), 'invalid')
  assert.throws(() => status(), /Installed Bundle changed/)
  console.log('Standalone upgrade, rollback, uninstall and reinstall passed')
} finally {
  await rm(sandbox.root, { recursive: true, force: true })
  await rm(root, { recursive: true, force: true })
}

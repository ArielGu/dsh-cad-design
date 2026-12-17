import { start, projectConfig } from '../../scripts/start.mjs'
import { connectPanel } from './installed-panel.mjs'
import { chromium } from 'playwright-core'
import {
  mkdtemp,
  copyFile,
  writeFile,
  readFile,
  chmod,
  symlink,
  rm,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const project = await projectConfig()
const file = process.argv[2]
const release = file
  ? {
      file,
      sha256: (
        await readFile(join('releases', file + '.sha256'), 'utf8')
      ).slice(0, 64),
    }
  : undefined
const base = await mkdtemp(resolve('.dsh/test-read-'))
let app, browser
try {
  await symlink(resolve('.dsh/node_modules'), join(base, 'node_modules'))
  await copyFile('tests/fixtures/idle-codex.cjs', join(base, 'codex'))
  await chmod(join(base, 'codex'), 0o700)
  await writeFile(join(base, 'read-only'), '')
  process.env.HOME = base
  delete process.env.CODEX_HOME
  process.env.PATH = base + ':' + process.env.PATH
  const trace = join(base, 'trace')
  app = await start({
    project,
    base,
    release,
    provider: 'codex',
    trace,
    stdio: 'pipe',
  })
  let data = ''
  for (const stream of [app.child.stdout, app.child.stderr])
    stream.on('data', (c) => (data += c))
  let url
  for (let i = 0; i < 600 && !url && app.child.exitCode === null; i++) {
    await wait(100)
    url = data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
  }
  assert(url, 'Web failed to start')
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await connectPanel(browser, url, app.key, true)
  await page.locator('.drawingPilot').waitFor()
  const editor = page.locator('[contenteditable=true]:visible').first()
  await editor.fill('读取当前绘图阶段')
  await editor.press('Enter')
  await page
    .getByText('读取完成', { exact: true })
    .first()
    .waitFor({ timeout: 45000 })
  const rows = (await readFile(trace, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(rows.length, 1)
  const [{ name, session, result }] = rows
  assert.equal(name, 'drawing_get_run')
  assert.equal(result.run, project.pin.run)
  assert.equal(result.version, project.pin.version)
  const { id, sha256 } = await page.evaluate(async (session) => {
    const res = await fetch(
      '/drawing/refresh?session=' + encodeURIComponent(session),
      { method: 'POST' },
    )
    const { run } = await res.json()
    return run.files
      .filter((f) => !f.issue)
      .sort((a, b) => a.bytes - b.bytes)[0]
  }, session)
  const download = await page.evaluate(
    async ({ session, id }) => {
      const url =
        '/drawing/file?session=' + encodeURIComponent(session) + '&id='
      const good = await fetch(url + id)
      const hash = await crypto.subtle.digest(
        'SHA-256',
        await good.arrayBuffer(),
      )
      return [
        good.status,
        Array.from(new Uint8Array(hash), (x) =>
          x.toString(16).padStart(2, '0'),
        ).join(''),
        (await fetch(url + 'unknown')).status,
      ]
    },
    { session, id },
  )
  assert.deepEqual(download, [200, sha256, 403])
  console.log('Run, version, artifact digest and invalid ID checked')
} finally {
  try {
    await browser?.close()
    await app?.close()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { digest, lockEntry } from '@dsh/server'
import { loadTeam } from 'dsh-drawing-agents/loader'
import assert from 'node:assert/strict'
import pin from './project.json' with { type: 'json' }
import { snapshot, root, base, home } from './driver.mjs'

const release = lockEntry('review')
const profile = join(home, 'profiles/web')
const plugin = join(profile, 'node_modules/dsh-ai-design-h9')
const dir = await mkdtemp(join(base, 'session-'))
const key = randomBytes(24).toString('hex')
const save = (path, data) =>
  writeFile(path, JSON.stringify(data), { mode: 0o600 })
const { version } = await snapshot()
const project = {
  root,
  pin: { ...pin, version },
  project: digest(root),
  metadata: {},
  keyHash: digest(key),
}
await save(join(dir, 'projects.json'), [project])
await save(join(dir, 'team.json'), loadTeam(root, root, pin))
await mkdir(plugin, { recursive: true })
await save(join(plugin, 'package.json'), {
  type: 'module',
  name: 'dsh-ai-design-h9',
  main: './command.mjs',
})
// The historical host loads the same command implementation as the new Bundle.
const command = JSON.stringify(
  new URL(
    '../../../bundles/dsh-ai-design/src/commands/checkout.ts',
    import.meta.url,
  ).href,
)
await writeFile(
  join(plugin, 'command.mjs'),
  `import { registerCheckout, inject } from ${command}
export { inject }
export async function apply(ctx) {
  const { advance } = await import(process.env.H9_DRIVER)
  return registerCheckout(ctx, advance)
}`,
)
await writeFile(
  join(profile, 'cordis.patch.yml'),
  '- insert:\n    - id: h9-checkout\n      name: dsh-ai-design-h9\n',
)
const child = spawn(
  process.execPath,
  [
    join(base, 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js'),
    '--profile',
    'web',
    '--no-open',
    '--port',
    '0',
  ],
  {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      DSH_HOME: home,
      LANG: 'en_US.UTF-8',
      DSH_REVIEW: dir,
      H9_DRIVER: new URL('driver.mjs', import.meta.url).href,
      H9_DECISION: process.env.H9_DECISION || '',
    },
    stdio: 'pipe',
  },
)
const done = once(child, 'exit')
let browser,
  data = ''
child.stdout.on('data', (b) => (data += b))
child.stderr.on('data', (b) => (data += b))
try {
  let url
  for (let i = 0; i < 600 && !url && child.exitCode === null; i++) {
    await wait(200)
    url = data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
  }
  assert(url && !data.includes('did not activate'), 'DSH activation failed')
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1500, height: 970 },
  })
  page.setDefaultTimeout(90000)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.addLocatorHandler(
    page.getByText('继续', { exact: true }),
    (b) => b.click(),
    { times: 1 },
  )
  await page.addLocatorHandler(
    page
      .locator('[role="presentation"]')
      .getByRole('button', { name: '关闭', exact: true })
      .last(),
    (b) => b.click(),
    { times: 1 },
  )
  const toggle = page.getByRole('button', { name: '打开右侧边栏' })
  await toggle.click()
  await page.getByText('绘图工作区', { exact: true }).first().click()
  const form = page.getByLabel('审阅码', { exact: true })
  await form.or(toggle).first().waitFor()
  if (await toggle.isVisible()) {
    await toggle.click()
    await page.getByText('绘图工作区', { exact: true }).first().click()
  }
  await form.fill(key)
  await page.getByText('连接只读项目').click()
  const board = page.locator('.drawingPilot')
  await board.waitFor()
  assert.equal(await board.getAttribute('data-version'), version)
  console.log('DSH bound', version, dir)
  const editor = page.locator('[contenteditable=true]:visible').first()
  await editor.fill('/ceiling-checkout')
  await editor.press('Enter')
  for (let i = 0; i < 1800; i++) {
    const result = await readFile(join(dir, 'result.json'), 'utf8').catch(
      () => null,
    )
    if (result) {
      const parsed = JSON.parse(result)
      console.log(parsed)
      assert(!parsed.error)
      await wait(800)
      break
    }
    if (i === 30) console.log('Waiting for the DSH command receipt')
    if (i === 1799) throw Error('No terminal receipt')
    await wait(500)
  }
} catch (error) {
  console.error(data.slice(-1300).replace(/token=[\w-]+/g, 'token=***'))
  throw error
} finally {
  await browser?.close()
  child.kill('SIGTERM')
  await done
  release()
}

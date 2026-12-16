import { createHash } from 'node:crypto'
import { startPilot } from '@dsh/web'
import { chromium } from 'playwright-core'
import {
  realpathSync,
  readFileSync,
  existsSync,
  renameSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'drawing-web-')))
mkdirSync(join(tmp, 'work'))
const root = join(tmp, 'fixtures')
mkdirSync(root)
const grants = []
function save(name, value) {
  writeFileSync(join(tmp, 'next'), JSON.stringify(value))
  renameSync(join(tmp, 'next'), join(root, name))
}
save('grants.json', grants)
const browser = await chromium.launch({ channel: 'chrome' })
let host
try {
  const p = await browser.newPage({
    viewport: { width: 1500, height: 970 },
    locale: 'zh-CN',
  })
  const image = await p.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 540
    c.height = 320
    const x = c.getContext('2d')
    x.fillStyle = '#fff'
    x.fillRect(0, 0, 540, 320)
    x.lineWidth = 6
    x.strokeStyle = '#374b59'
    x.strokeRect(32, 32, 476, 256)
    x.strokeRect(380, 32, 128, 124)
    x.lineWidth = 2
    x.strokeStyle = '#a65b26'
    for (const i of [100, 205, 310])
      for (const j of [85, 161, 237]) {
        x.beginPath()
        x.arc(i, j, 9, 0, Math.PI * 2)
        x.stroke()
      }
    return c.toDataURL()
  })
  const bytes = Buffer.from(image.split(',')[1], 'base64')
  save('picture.json', {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  })
  for (const sample of ['A', 'B', 'C']) {
    writeFileSync(join(root, sample + '.png'), bytes)
    save(sample + '.json', 1)
  }
  host = await startPilot(tmp)
  const url = await host.ready
  async function open(p) {
    p.setDefaultTimeout(25000)
    p.on('pageerror', (e) => console.log(e.message.slice(0, 150)))
    await p.goto(url, { waitUntil: 'domcontentloaded' })
    await p.getByText('继续', { exact: true }).click()
    // The optional welcome dialog can arrive after the workspace is visible.
    const dismiss = p
      .locator('[role="presentation"]')
      .getByRole('button', { name: '关闭', exact: true })
      .last()
    await p.addLocatorHandler(
      dismiss,
      async (button) => {
        await button.click()
      },
      { times: 1 },
    )
    await p.getByRole('button', { name: '打开右侧边栏' }).click()
    await p.getByText('绘图工作区', { exact: true }).first().click()
  }
  const q = await browser.newPage({
    viewport: { width: 1500, height: 970 },
    locale: 'zh-CN',
  })
  await Promise.all([open(p), open(q)])
  async function grant(page, sample) {
    const panel = page
      .locator('[data-session]')
      .filter({ hasText: '重新连接绘图样例' })
    const session = await panel.getAttribute('data-session')
    const { peer, live } = await page.evaluate(
      async (session) =>
        (await fetch('/drawing/identity?session=' + session)).json(),
      session,
    )
    assert(live)
    grants.push({ peer, session, sample })
    save('grants.json', grants)
    await panel.click()
    await page.locator('.drawingPilot[data-sample="' + sample + '"]').waitFor()
    return session
  }
  async function newSession(page) {
    await page.getByText('新建隔离样例会话', { exact: true }).click()
    await page.locator('[data-session]').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '打开右侧边栏' }).click()
    await page.getByText('绘图工作区', { exact: true }).first().click()
  }
  // Check the wire before the React session filter can discard stray events.
  const received = []
  const network = await q.context().newCDPSession(q)
  await network.send('Network.enable')
  network.on('Network.eventSourceMessageReceived', (event) => {
    if (event.eventName === 'message') received.push(JSON.parse(event.data))
  })
  const a = await grant(p, 'A')
  await newSession(q)
  const b = await grant(q, 'B')
  const board = p.locator('.drawingPilot')
  await board.getByText('流程受阻', { exact: true }).waitFor()
  assert.match(await board.innerText(), /2 \/ 7/)
  assert(await board.getByText('关联当前会话').isDisabled())
  await board.getByText('图纸预览', { exact: true }).click()
  await p.waitForFunction(
    () =>
      document.querySelector('.drawingPilot .sheet img')?.naturalWidth === 540,
  )
  await board.getByTitle('放大', { exact: true }).click()
  await board.getByText('125%').waitFor()
  assert(await board.getByText('提出修改意见').isDisabled())
  await board.getByTitle('缩小', { exact: true }).click()
  await board.getByText('100%').waitFor()
  if (process.env.PILOT_SCREENSHOT)
    await p.screenshot({ path: process.env.PILOT_SCREENSHOT })
  await board.locator('nav button').nth(2).click()
  await board.getByText('阶段成果', { exact: false }).first().waitFor()
  await board.locator('.asset button[title="sample.png"]').first().click()
  await board.locator('.sheet img').waitFor()
  console.log(
    'Official Web: tab, Board, 2/7 blocked, Viewer zoom, artifact and read-only controls passed',
  )
  assert.notEqual(a, b)
  assert.notEqual(grants[0].peer, grants[1].peer)
  const request = (page, path, method = 'GET') =>
    page.evaluate(
      async ({ path, method }) => {
        const res = await fetch('/drawing/' + path, { method })
        return {
          status: res.status,
          body: res.headers.get('content-type')?.includes('json')
            ? await res.json()
            : null,
        }
      },
      { path, method },
    )
  const refresh = (session) => 'refresh?session=' + session
  const download = (session, id) => 'file?session=' + session + '&id=' + id
  const stream = (session) => 'events?session=' + session
  assert.equal((await request(p, download(a, 'A-picture'))).status, 200)
  assert.equal((await request(q, download(a, 'A-picture'))).status, 403)
  assert.equal((await request(p, download(a, 'B-picture'))).status, 403)
  assert.equal((await request(q, refresh(a), 'POST')).status, 403)
  assert.equal((await request(p, stream(b))).status, 403)
  const anonymous = await fetch(
    new URL('/drawing/' + download(a, 'A-picture'), url),
    { headers: { 'sec-fetch-site': 'same-origin' } },
  )
  assert([401, 403].includes(anonymous.status))
  writeFileSync(join(root, 'A.png'), 'changed')
  assert.equal((await request(p, download(a, 'A-picture'))).status, 409)
  writeFileSync(join(root, 'A.png'), bytes)
  const revision = (page, sample, n) =>
    page
      .locator(
        '.drawingPilot[data-sample="' +
          sample +
          '"][data-revision="' +
          n +
          '"]',
      )
      .waitFor()
  save('A.json', 2)
  await revision(p, 'A', 2)
  await revision(q, 'B', 1)
  assert.equal((await request(p, refresh(a), 'POST')).body.revision, 2)
  console.log('Grants, file integrity, refresh and isolated updates passed')
  save('disconnect.json', a)
  await p.locator('button[data-session]').waitFor({ timeout: 5000 })
  save('A.json', 3)

  await revision(p, 'A', 3)
  await revision(q, 'B', 1)
  console.log('Reconnection passed')
  await q.evaluate(async (session) => {
    const stream = await fetch('/drawing/events?session=' + session)
    const reader = stream.body.getReader()
    await reader.read()
    await reader.cancel()
  }, b)
  await q.locator('button[data-session]').click()
  await revision(q, 'B', 1)
  console.log('Duplicate subscription replaced')
  await newSession(p)
  const c = await grant(p, 'C')
  assert.notEqual(a, c)
  save('A.json', 4)
  save('C.json', 5)
  await revision(p, 'C', 5)
  await revision(q, 'B', 1)
  assert(received.length >= 2)
  assert(
    received.every(
      (row) => row.session === b && row.sample === 'B' && row.revision === 1,
    ),
  )
  save('stop', true)
  for (let i = 0; i < 100 && !existsSync(join(tmp, 'released.json')); i++)
    await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(JSON.parse(readFileSync(join(tmp, 'released.json'))), {
    active: 2,
    streams: 0,
  })
  const removed = await request(p, refresh(c), 'POST')
  assert([404, 405].includes(removed.status), JSON.stringify(removed))
  console.log('Session switch and disposal passed')
} finally {
  await browser.close()
  await host?.stop()
  rmSync(tmp, { force: true, recursive: true })
}

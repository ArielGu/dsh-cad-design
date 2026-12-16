import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Workspace } from '@dsh/legacy-web/main/sessions/workspace'
import { webServer } from '@dsh/legacy-web/main/web/server'

import { mkdtemp, realpath, writeFile, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { digest } from '@dsh/server'
const cwd = await realpath(await mkdtemp(join(tmpdir(), 'dsh-web-')))
const run_id = 'example--ceiling--r0001'
const drawing_type = 'ceiling_layout'
const task = '.codex/tasks/example'
const dir = task + '/runs/' + run_id
await mkdir(join(cwd, dir, 'artifacts'), { recursive: true })
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const file = { path: dir + '/artifacts/test.png', sha256: digest(image) }
await writeFile(join(cwd, file.path), image)
await writeFile(
  join(cwd, task, 'task.yaml'),
  JSON.stringify({
    task: { task_id: 'example' },
    stores: { example: { runs: [{ run_id, drawing_type }] } },
  }),
)
const update = async (status: string, blocked = false) =>
  writeFile(
    join(cwd, dir, 'manifest.yaml'),
    JSON.stringify({
      task: { task_id: 'example', store_id: 'example' },
      run: {
        run_id,
        drawing_type,
        status,
        domain_skill_pack_version: '1.128.0',
      },
      production_block: blocked
        ? {
            stage: 'approval',
            failure_kind: 'business_validation_failure',
            blocked_reason_code: 'TEST_VALIDATION',
          }
        : undefined,
      stages: [{ id: 'approval', status: 'pending', gate: { type: 'human' } }],
      accepted_artifacts: { preview: file },
    }),
  )
await update('running', true)
let received = ''
const workspace = new Workspace(
  cwd,
  {
    indexDir: cwd,
    command: process.execPath,
    args: [resolve('tests/fixtures/codex-fixture.mjs')],
  },
  {
    provider: 'local',
    model: 'analysis-test',
    history: join(cwd, 'history.json'),
    probe: async () => {},
    run: async (request) => {
      received = request.text
      return '分析测试完成'
    },
  },
)
const server = webServer(
  0,
  [{ id: 'demo', name: '测试门店', path: cwd }],
  () => workspace,
)
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
assert(address && typeof address !== 'string')
const url = 'http://127.0.0.1:' + address.port
const browser = await chromium.launch({ channel: 'chrome' })
try {
  await workspace.start()
  assert.equal((await fetch(url + '/api/projects')).status, 403)
  const context = await browser.newContext()
  context.setDefaultTimeout(12000)
  const page = await context.newPage()
  await page.goto(url)
  await page.waitForSelector('.green')
  await page.getByText('流程受阻', { exact: true }).waitFor()
  await page.getByText('TEST_VALIDATION').waitFor()
  assert.match(await page.locator('.progressTitle').innerText(), /1.128.0/)
  assert.equal(await page.getByText('草拟确认回复').count(), 0)
  await update('running')
  await page.getByText('等待人工确认', { exact: true }).waitFor()
  await page.getByLabel('会话引擎').selectOption('harness')
  assert.equal(await page.getByText('草拟确认回复').count(), 0)
  await page.getByLabel(/附上阶段摘要/).check()
  await page.locator('textarea').fill('仅分析')
  await page.getByTitle('发送', { exact: true }).click()
  await page.getByText('分析测试完成', { exact: true }).waitFor()
  assert.match(received, /approval/)
  assert(!received.includes(run_id) && !received.includes(cwd))
  await page.reload()
  await page.getByText('分析测试完成', { exact: true }).waitFor()
  await page.keyboard.press('Control+k')
  await page.getByText('草拟确认回复').click()
  assert.equal(await page.locator('.user').count(), 0)
  await page.locator('.overview').click()
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLImageElement>('.sheet img')?.naturalWidth ===
      1,
  )
  await page.getByTitle('放大', { exact: true }).click()
  await page.getByText('125%').waitFor()
  const downloaded = page.waitForEvent('download')
  await page.getByTitle('下载成果').click()
  assert.equal((await downloaded).suggestedFilename(), 'test.png')
  await page.locator('nav button').first().click()
  await page.locator('textarea').fill('审查平面布置')
  await page.getByTitle('发送', { exact: true }).click()
  await page.getByText('允许执行命令？').waitFor()
  await page.reload()
  await page.getByText('允许执行命令？').waitFor()
  await page.getByText('已关联当前会话').waitFor()
  assert.match(
    await page.locator('.user').innerText(),
    /Run: example--ceiling--r0001/,
  )
  const other = await context.newPage()
  await other.goto(url)
  await other.getByText('允许执行命令？').waitFor()
  const id = workspace.state.pending[0].id
  await page.getByText('拒绝', { exact: true }).click()
  await other.getByText('选择审核版本').waitFor()
  await assert.rejects(
    workspace.execute({ type: 'reply', id, allow: true }),
    /已处理/,
  )
  await page.locator('.request input').fill('V2')
  await page.getByText('提交', { exact: true }).click()
  await page.getByText('已选择 V2').waitFor()
  assert.equal(await page.locator('.user').count(), 1)
  await page.getByTitle('停止执行').click()
  await page.getByText('已停止本轮执行').waitFor()
  await page.getByText('等待人工确认', { exact: true }).waitFor()
  await page.getByTitle('仅分析', { exact: true }).click()
  await page.getByLabel('带回 Codex 草稿').selectOption('abc')
  await page.waitForFunction(() =>
    document.querySelector('textarea')?.value.includes('分析测试完成'),
  )
  assert.equal(await page.locator('.user').count(), 1)
  await update('abandoned')
  await page.getByText('已放弃', { exact: true }).waitFor()
  await page.getByTitle('发送', { exact: true }).click()
  await page.getByText(/关联的运行或版本已变化/).waitFor()
  assert.equal(await page.locator('.user').count(), 1)
  await page.getByText('已放弃', { exact: true }).waitFor()
  await page.getByTitle('执行详情').click()
  await page.locator('.inspector').waitFor()
  console.log(
    'Browser test passed: session, reload, approval, two tabs, user input, stream, interrupt',
  )
} finally {
  await browser.close()
  server.close()
  server.closeAllConnections()
  await workspace.stop()
  await rm(cwd, { recursive: true, force: true })
}

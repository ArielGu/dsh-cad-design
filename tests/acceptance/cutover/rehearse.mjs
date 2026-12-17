import { projects } from './projects.mjs'
import { copyFile, mkdtemp, rm, symlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { lockEntry, digest } from '@dsh/server'
import { start, runtime } from '../../../scripts/start.mjs'
import { agentModel, askDrawing } from '../drawing-agent.mjs'
import { connectPanel } from '../installed-panel.mjs'
import { inventory } from './legacy.mjs'
import { history } from './history.mjs'
import { execFileSync } from 'node:child_process'
function delivery() {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['tests/acceptance/ceiling-layout/verify.mjs'],
      {
        encoding: 'utf8',
      },
    ),
  )
}
const before = await history()
const original = delivery()
console.log('Legacy', JSON.stringify(before))
const base = await realpath(await mkdtemp(join(runtime, 'test-')))
await symlink(join(runtime, 'node_modules'), join(base, 'node_modules'))
const browser = await chromium.launch({ channel: 'chrome' })
const model = await agentModel(base, false, false)
async function cycle(baseline, previous) {
  const app = await start({
    base,
    project: projects[Number(baseline)],
    stdio: 'pipe',
    testKey: model.env.DRAWING_TEST_KEY,
    prepare: (home) =>
      copyFile(
        join(base, 'bundle-home/profiles/web/cordis.patch.yml'),
        join(home, 'profiles/web/cordis.patch.yml'),
      ),
  })
  try {
    assert.throws(() => lockEntry('legacy'), /已运行/)
    let data = ''
    for (const stream of [app.child.stdout, app.child.stderr])
      stream.on('data', (chunk) => (data += chunk))
    let url
    for (let i = 0; i < 450 && !url && app.child.exitCode === null; i++) {
      await wait(200)
      url = data.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
    }
    if (!url || data.includes('did not activate'))
      throw Error(data.slice(-850).replace(/token=[\w-]+/g, 'token=***'))
    const connect = async () => {
      const page = await connectPanel(browser, url, app.key, true)
      const board = page.locator('.drawingPilot')
      await board.waitFor()
      const session = await board.getAttribute('data-session')
      assert(session)
      const snapshot = await page.evaluate(
        async (s) =>
          (
            await fetch('/drawing/refresh?session=' + s, { method: 'POST' })
          ).json(),
        session,
      )
      assert.equal(snapshot.project, app.staged.config.project)
      assert.deepEqual(inventory(snapshot.run), inventory(app.staged.run))
      const info = {
        session: digest(session),
        version: snapshot.run.version,
        inventory: digest(JSON.stringify(inventory(snapshot.run))),
      }
      console.log('DSH', info)
      return { page, info }
    }
    const { page, info } = await connect()
    if (previous) assert.deepEqual(info, previous)
    else if (baseline) await askDrawing(page, false, model, false)
    await page.close()
    if (!previous) {
      const back = await connect()
      assert.deepEqual(back.info, info)
      await back.page.close()
    }
    return info
  } finally {
    await app.close()
  }
}
try {
  const live = await cycle(false)
  await cycle(false, live)
  assert.equal(live.inventory, before[0].inventory)
  const old = await cycle(true)
  assert.equal(old.inventory, before[1].inventory)
  assert.notEqual(live.session, old.session)
  await cycle(true, old)
  assert.equal(model.results.length, 4)
} finally {
  await browser.close()
  model.close()
  await rm(base, { recursive: true, force: true })
}

assert.deepEqual(await history(), before)
assert.deepEqual(delivery(), original)
console.log('回退核对通过', original.receipt)

import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { workspaceConfig } from '../../scripts/start.mjs'
import { connectPanel } from './installed-panel.mjs'

// A read-only model-free smoke test of the already running, installed application.
// Bind each configured Run and verify a fresh browser reopens its saved session.
const { workspace } = await workspaceConfig()
const { url, key } = JSON.parse(
  await readFile('.dsh/application/connection.json', 'utf8'),
)
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+$/)
const browser = await chromium.launch({ channel: 'chrome' })
const ids = new Set()
try {
  for (const { run } of workspace.pins) {
    let session
    for (let i = 0; i < 2; i++) {
      const page = await connectPanel(browser, url, key, true, run)
      const panel = page.locator('.drawingPilot')
      await panel.waitFor()
      const id = await panel.getAttribute('data-session')
      assert(id)
      if (session) assert.equal(id, session)
      else assert(!ids.has(id))
      session = id
      ids.add(id)
      await page.close()
    }
    console.log(run, session)
  }
} finally {
  await browser.close()
}

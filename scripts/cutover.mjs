import { ThreadIndex } from '@dsh/legacy-web/main/sessions/thread-index'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { Workspace } from '@dsh/legacy-web/main/sessions/workspace'
import { webServer } from '@dsh/legacy-web/main/web/server'
import { digest } from '@dsh/server'

// Project-scoped UI identifiers intentionally differ between hosts.
export function inventory({ key, files, ...run }) {
  return JSON.parse(
    JSON.stringify({
      ...run,
      files: files.map(({ id, ...file }) => file),
    }),
  )
}

export async function legacy({ config, run }) {
  const { root, project } = config
  new ThreadIndex(root, root).record('old-review')
  const workspace = new Workspace(root, {
    indexDir: root,
    command: process.execPath,
    args: [resolve('tests/fixtures/codex-fixture.mjs'), '--history'],
  })
  const server = webServer(
    0,
    [{ id: project, path: root, name: '探十里店' }],
    () => workspace,
  )
  let browser
  try {
    await workspace.start()
    await workspace.execute({ type: 'refresh' })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    browser = await chromium.launch({ channel: 'chrome' })
    const page = await browser.newPage()
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.getByText('探十里店历史复核', { exact: true }).first().waitFor()
    const snapshot = await page.evaluate(
      (project) =>
        new Promise((resolve, reject) => {
          const events = new EventSource('/api/' + project + '/events')
          events.onmessage = (e) => {
            events.close()
            resolve(JSON.parse(e.data))
          }
          events.onerror = () => {
            events.close()
            reject(Error('Legacy SSE failed'))
          }
        }),
      project,
    )
    assert.equal(snapshot.status, 'ready')
    assert.deepEqual(snapshot.pending, [])
    assert.deepEqual(
      snapshot.chats.map((c) => [c.engine, c.id, c.turn]),
      [['codex', 'old-review', undefined]],
    )
    const selected = snapshot.catalog.runs.filter(
      (r) => r.id === run.id && r.task === run.task,
    )
    assert.equal(selected.length, 1)
    const result = inventory(selected[0])
    assert.deepEqual(result, inventory(run))
    const file = selected[0].files.find((f) => f.format === 'png')
    const res = await page.request.get(
      new URL(page.url()).origin +
        '/api/' +
        project +
        '/files/' +
        file.id +
        '?download=1',
    )
    assert.equal(res.status(), 200)
    assert.equal(digest(await res.body()), file.sha256)
    console.log(
      'Legacy snapshot, history ownership and download passed',
      result.files.length,
    )
    return { project, history: snapshot.chats, run: result }
  } finally {
    const stopped = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await browser?.close()
    await stopped
    await workspace.stop()
  }
}

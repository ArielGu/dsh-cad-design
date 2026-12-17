import { legacyCommand } from '@dsh/legacy-web/main/runtime/codex'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import assert from 'node:assert/strict'
import { realpath, readFile } from 'node:fs/promises'
import { ThreadIndex } from '@dsh/legacy-web/main/sessions/thread-index'
import { Workspace } from '@dsh/legacy-web/main/sessions/workspace'
import { digest, lockEntry, readPinnedRun } from '@dsh/server'
import { projects } from './projects.mjs'
import { parse } from 'yaml'
import { join } from 'node:path'
import { inventory } from './legacy.mjs'

export async function history() {
  const release = lockEntry('legacy')
  const result = []
  const seen = new Set()
  try {
    for (const { source: path, pin } of projects) {
      const cwd = await realpath(path)
      const ids = new ThreadIndex(cwd).ids()
      assert(ids.size > 0)
      const workspace = new Workspace(cwd)
      const adapter = new CodexAdapter({ cwd, command: legacyCommand() })
      try {
        await adapter.start()
        await workspace.start()
        const state = workspace.state
        assert.equal(state.status, 'ready')
        while (workspace.state.more)
          await workspace.execute({ type: 'history' })
        const chats = workspace.state.chats
        assert(chats.every((c) => ids.has(c.id)))
        const archive = new Set()
        let cursor = null
        do {
          const page = await adapter.request('thread/list', {
            cwd,
            archived: true,
            limit: 40,
            cursor,
          })
          for (const t of page.data) if (t.cwd === cwd) archive.add(t.id)
          cursor = page.nextCursor
        } while (cursor)
        const threads = []
        for (const id of [...ids].sort()) {
          assert(!seen.has(id))
          seen.add(id)
          const chat = chats.find((c) => c.id === id && c.engine === 'codex')
          const { thread } = await adapter.request('thread/read', {
            threadId: id,
            includeTurns: true,
          })
          assert(
            thread.id === id &&
              thread.cwd === cwd &&
              thread.turns.length &&
              thread.turns.at(-1).status !== 'inProgress',
          )
          threads.push({
            id: digest(id),
            archived: archive.has(id),
            turns: thread.turns.length,
            content: digest(JSON.stringify(thread.turns)),
          })
          if (archive.has(id)) {
            assert(!chat)
            continue
          }
          assert(chat && !chat.turn)
          await workspace.execute({ type: 'open', id })
          assert(chat.messages?.length)
        }
        assert.equal(workspace.state.pending.length, 0)
        await workspace.execute({ type: 'refresh' })
        const run = workspace.state.catalog.runs.find(
          (r) => r.id === pin.run && r.task === pin.task,
        )
        assert(run)
        const expected = inventory(await readPinnedRun(cwd, pin))
        assert.deepEqual(inventory(run), expected)
        const manifest = await readFile(
          join(cwd, '.codex/tasks', pin.task, 'runs', pin.run, 'manifest.yaml'),
        )
        assert.equal(digest(manifest), pin.version)
        const handoffs = parse(manifest.toString())
          .stages.filter((s) => s.status === 'completed')
          .map((s) => s.handoff_sha256)
        result.push({
          handoffs,
          project: digest(cwd),
          threads,
          run: run.id,
          version: run.version,
          pack: pin.packHash,
          files: run.files.length,
          inventory: digest(JSON.stringify(expected)),
        })
      } finally {
        await Promise.all([workspace.stop(), adapter.stop()])
      }
    }
    return result
  } finally {
    release()
  }
}
if (import.meta.main) console.log(JSON.stringify(await history(), null, 2))

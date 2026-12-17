import assert from 'node:assert/strict'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import { digest } from '@dsh/server'
import pin from '../../../configs/projects/tanshili.json' with { type: 'json' }
import { inspectCeiling } from './inspect-ceiling.mjs'
const { cwd, run, execution, audit, inputs, knowledgeCount, skillHash } =
  await inspectCeiling()
console.log('BLOCKED', run.block.code, {
  manifest: run.version,
  pack: pin.packHash,
  execution,
  inputs,
  knowledgeCount,
  skillHash,
  retryReady: audit.retry_ready,
  required: audit.repair_validation_kind,
})

if (process.argv.includes('--history')) {
  const adapter = new CodexAdapter({ cwd })
  try {
    await adapter.start()
    const ids = new Set()
    const cursors = new Set()
    let cursor = null
    do {
      assert(!cursors.has(cursor))
      cursors.add(cursor)
      const page = await adapter.request('thread/list', {
        cwd,
        limit: 40,
        archived: false,
        sortKey: 'updated_at',
        cursor,
      })
      for (const thread of page.data) if (thread.cwd === cwd) ids.add(thread.id)
      cursor = page.nextCursor
    } while (cursor)
    console.log(
      'Unarchived Codex thread IDs',
      ids.size,
      digest(JSON.stringify([...ids].sort())),
    )
  } finally {
    await adapter.stop()
  }
}

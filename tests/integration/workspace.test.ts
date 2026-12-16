import { test, expect, vi } from 'vitest'
import { resolve } from 'node:path'
import { Workspace } from '@dsh/legacy-web/main/sessions/workspace'
import { id, root, path, make, put } from '../fixtures/workflow'
test('sends the selected run context and rejects stale references', async () => {
  const w = new Workspace(root, {
    indexDir: root,
    command: process.execPath,
    args: [resolve('tests/fixtures/codex-fixture.mjs')],
  })
  try {
    await w.start()
    await w.execute({ type: 'refresh' })
    const { key, version } = w.state.catalog!.runs[0]
    const a = {
      type: 'send' as const,
      text: 'test',
      model: 'mock',
      effort: 'high',
      run: { key, version },
    }
    await w.execute(a)
    await vi.waitFor(() =>
      expect(w.state.chats[0].messages?.[0].text).toContain('Run: ' + id),
    )
    await w.execute({ type: 'stop', id: 'abc', turn: 't' })
    await vi.waitFor(() => expect(w.state.chats[0].turn).toBeUndefined())
    await put(path, JSON.stringify(make()) + ' ')
    await expect(w.execute({ ...a, id: 'abc' })).rejects.toThrow(
      '任务清单已变化',
    )
  } finally {
    await w.stop()
  }
})

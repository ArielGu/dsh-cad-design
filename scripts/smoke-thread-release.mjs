import { CodexRuntime, legacyCommand } from '@dsh/legacy-web/main/runtime/codex'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import { realpathSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
const cwd = realpathSync(process.argv[2] || '.')
const runtime = new CodexRuntime(cwd, () => {})
const other = new CodexAdapter({ cwd, command: legacyCommand() })
try {
  await runtime.start()
  assert.equal(runtime.state.status, 'ready')
  const model =
    runtime.state.models.find((m) => m.efforts.includes('low')) ||
    runtime.state.models[0]
  const action = {
    type: 'send',
    model: model.id,
    effort: model.efforts.includes('low') ? 'low' : model.defaultEffort,
  }
  console.log('Testing release with', model.id)
  const { id } = await runtime.execute({
    ...action,
    text: 'DSH 与 Codex Desktop 交接测试。不要调用工具，不读写文件。请仅回复 DSH-READY-76。',
  })
  console.log('Thread', id)
  const chat = runtime.state.chats.find((c) => c.id === id)
  const until = Date.now() + 150000
  while (chat.turn && Date.now() < until) await wait(100)
  assert(!chat.turn)
  assert(
    chat.messages.some(
      (m) => m.kind === 'assistant' && m.text.includes('DSH-READY-76'),
    ),
    chat.messages.find((m) => m.kind === 'error')?.text?.slice(0, 120),
  )
  await runtime.execute({ type: 'open', id })
  await other.start()
  const { thread } = await other.request('thread/resume', {
    threadId: id,
    cwd,
    approvalPolicy: 'never',
    sandbox: 'read-only',
  })
  assert.equal(thread.id, id)
  assert.equal(thread.turns.length, 1)
  await assert.rejects(
    runtime.execute({ ...action, id, text: '占用测试，请仅回复 BUSY' }),
    /占用/,
  )
  console.log('Concurrent writer blocked, history preserved')
  await other.stop()
  await runtime.execute({ type: 'open', id })
  assert.equal(chat.messages.filter((m) => m.kind === 'user').length, 1)
} finally {
  await other.stop()
  await runtime.stop()
}

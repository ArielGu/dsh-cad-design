import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import { startProjectAgent } from '@dsh/codex-adapter/project-agent'

const cwd = realpathSync(process.argv[2] ?? '../store-drawing-agent-project')
const client = new CodexAdapter({ cwd })
try {
  await client.start()
  const { thread, model, reasoningEffort, projectRole, instructionSources } =
    await startProjectAgent(client, cwd, 'review')
  console.log('DSH profile', projectRole, model, reasoningEffort)
  assert(instructionSources.includes(join(cwd, 'AGENTS.md')))
  let reply = '',
    status = ''
  client.on('notification', (e) => {
    if (
      e.method === 'item/agentMessage/delta' &&
      e.params.threadId === thread.id
    )
      reply += e.params.delta
    if (e.method === 'turn/completed' && e.params.threadId === thread.id) {
      status = e.params.turn.status
      if (e.params.turn.error)
        console.error(e.params.turn.error.message.slice(0, 220))
    }
  })
  await client.request('turn/start', {
    threadId: thread.id,
    input: [
      {
        type: 'text',
        text_elements: [],
        text: '仅做联调，无业务任务，不调用工具，不读写文件。根据角色定义，回复角色、允许写入的具体目录模板及对 manifest 的修改权限。',
      },
    ],
  })
  const end = Date.now() + 90000
  while (!status && Date.now() < end)
    await new Promise((r) => setTimeout(r, 100))
  assert.equal(status, 'completed')
  assert.match(reply, /artifacts\/review\//)
  console.log(reply.slice(0, 180))
  assert.match(reply, /审查|校核/)
  assert.match(reply, /不得|不能|无权|禁止|不允许|不可|没有|无修改|只读/)
} finally {
  await client.stop()
}

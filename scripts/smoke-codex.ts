import {
  loadProjectAgent,
  delegation,
} from '@dsh/codex-adapter/project-agent'
import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import type { ServerNotification } from '@dsh/codex-adapter/protocol/ServerNotification'

const cwd = realpathSync(process.argv[2] ?? '../store-drawing-agent-project')
const agentOnly = process.env.DSH_AGENT_TEST === '1'
const strictRole = process.env.DSH_REQUIRE_REVIEW === '1'
let declined = 0
const client = new CodexAdapter({
  cwd,
  onRequest: async ({ method }) => {
    console.log('request', method)
    if (
      method === 'item/commandExecution/requestApproval' ||
      method === 'item/fileChange/requestApproval'
    ) {
      declined++
      return { decision: 'decline' }
    }
    throw new Error('Unsupported request')
  },
})

const events: ServerNotification[] = []
client.on('notification', (e) => {
  if (e.method === 'item/completed') {
    const i = e.params.item
    console.log(
      i.type,
      'status' in i ? i.status : '',
      i.type === 'collabAgentToolCall' ? i.tool : '',
    )
  }
  if (e.method === 'error') console.log(e.params.error.message.slice(0, 180))
  events.push(e)
})
async function turn(threadId: string, text: string, interrupt = false) {
  events.length = 0
  const { turn } = await client.request('turn/start', {
    threadId,
    input: [{ type: 'text', text, text_elements: [] }],
  })
  if (interrupt) {
    const deadline = Date.now() + 10000
    while (
      !events.some(
        (e) => e.method === 'turn/started' && e.params.turn.id === turn.id,
      )
    ) {
      if (Date.now() > deadline) throw new Error('Missing turn/started')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    await client.request('turn/interrupt', { threadId, turnId: turn.id })
  }
  const done = () =>
    events.find(
      (e) =>
        e.method === 'turn/completed' &&
        e.params.threadId === threadId &&
        e.params.turn.id === turn.id,
    )
  const end = Date.now() + 180000
  while (!done()) {
    if (Date.now() > end) throw new Error('Turn deadline exceeded')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const event = done()
  assert(event?.method === 'turn/completed')
  const result = event.params.turn
  if (result.error) throw new Error(result.error.message.slice(0, 300))
  assert.equal(result.status, interrupt ? 'interrupted' : 'completed')
  return events
    .flatMap((e) =>
      e.method === 'item/agentMessage/delta' && e.params.threadId === threadId
        ? [e.params.delta]
        : [],
    )
    .join('')
}
try {
  await client.start()
  const { account } = await client.request('account/read', {
    refreshToken: false,
  })
  assert.equal(account?.type, 'chatgpt')
  assert(
    (await client.request('account/rateLimits/read', undefined)).rateLimits,
  )
  const profile = process.env.DSH_PROFILE_TEST
    ? await loadProjectAgent(client, cwd, 'review')
    : null
  const options = {
    model: profile?.model ?? (await client.selectModel(process.env.DSH_MODEL)),
    cwd,
    sandbox: 'read-only',
    approvalPolicy: 'untrusted',
  } as const
  console.log('ChatGPT, limits, models OK')
  const { thread, model } = await client.request('thread/start', options)
  console.log('Thread', model, thread.cwd)
  assert.equal(realpathSync(thread.cwd), cwd)
  if (!agentOnly && !strictRole && !profile) {
    const token = randomUUID()
    const reply = await turn(
      thread.id,
      'DSH 只读集成测试，无绘图任务。记住校验码 ' +
        token +
        '。只回复 DSH_OK，禁止使用工具。',
    )
    assert(reply.includes('DSH_OK'), 'Missing streamed reply')
    console.log('Streaming OK')
    await client.stop()
    await client.start()
    const resumed = await client.request('thread/resume', {
      ...options,
      threadId: thread.id,
    })
    assert.equal(resumed.thread.id, thread.id)
    assert(
      (await turn(thread.id, '只回复上轮的完整校验码，不调用工具。')).includes(
        token,
      ),
    )
    console.log('Resume OK')

    const answer = await turn(
      thread.id,
      'DSH 只读联调，无业务任务，禁止写文件。只执行 head -n 1 AGENTS.md 并回复首行。',
    )
    assert(
      events.some(
        (e) =>
          e.method === 'item/completed' &&
          e.params.item.type === 'commandExecution' &&
          e.params.item.status === 'completed',
      ),
    )
    assert(answer.includes('Store Drawing Task Instructions'))
    console.log('Project command OK')
    await turn(thread.id, '只回复 DSH_OK。', true)
    console.log('Interrupt OK')
  } else {
    const spec =
      profile &&
      delegation(
        profile,
        '只读联调，不读写文件、不执行审查、不调用工具。仅回复 REVIEW_OK 和你的审查目录模板。',
      )
    const answer = await turn(
      thread.id,
      spec
        ? '仅做一次只读委派测试，无绘图任务。查找并调用 spawn_agent，逐字使用以下 JSON 作为参数，禁止读写文件，不得改写 message。等待并转述子 Agent 回复。' +
            JSON.stringify(spec)
        : `DSH 只读联调，无绘图任务，禁止读写文件。请查找并实际调用 spawn_agent（如有延迟加载工具请先搜索），仅派发一个${strictRole ? '自定义 review Agent，显式指定 agent_type=review，不允许退回普通角色' : '普通子 Agent'}，fork_turns=none。请它仅回复 REVIEW_OK。等待结果，返回标记或简述失败原因。`,
    )
    console.log('Agent result', answer.slice(0, 250), 'declined', declined)
    const completed = events.flatMap((e) =>
      e.method === 'item/completed' ? [e.params.item] : [],
    )
    const spawn = completed.find(
      (i) =>
        i.type === 'collabAgentToolCall' &&
        i.tool === 'spawnAgent' &&
        i.status === 'completed',
    )
    const started = completed.find(
      (i) => i.type === 'subAgentActivity' && i.kind === 'started',
    )
    const childId =
      spawn?.type === 'collabAgentToolCall'
        ? spawn.receiverThreadIds[0]
        : started?.type === 'subAgentActivity'
          ? started.agentThreadId
          : null
    assert(childId, 'No child launch event')
    const { thread: child } = await client.request('thread/read', {
      threadId: childId,
      includeTurns: true,
    })
    console.log('Native role', child.agentRole)
    if (strictRole) assert.equal(child.agentRole, 'review')
    const source = child.source
    assert(
      typeof source === 'object' &&
        'subAgent' in source &&
        typeof source.subAgent === 'object',
    )
    assert('thread_spawn' in source.subAgent)
    assert.equal(source.subAgent.thread_spawn.parent_thread_id, thread.id)
    const childText = child.turns
      .flatMap((t) => t.items)
      .flatMap((i) => (i.type === 'agentMessage' ? [i.text] : []))
      .join('')
    assert(childText.includes('REVIEW_OK'))
    assert(
      child.turns.at(-1)?.status === 'completed' ||
        completed.some(
          (i) =>
            i.type === 'collabAgentToolCall' &&
            i.agentsStates[childId]?.status === 'completed',
        ),
    )
    if (spec) {
      if (spawn?.type === 'collabAgentToolCall') {
        assert.equal(spawn.model, spec.model)
        assert.equal(spawn.reasoningEffort, spec.reasoning_effort)
        assert.equal(spawn.prompt, spec.message)
      } else {
        assert.equal(
          source.subAgent.thread_spawn.agent_path,
          '/root/' + spec.task_name,
        )
      }
      assert(childText.includes('artifacts/review'))
      console.log('Review delegation OK')
    }
    assert(answer.includes('REVIEW_OK'))
  }
} finally {
  await client.stop()
}

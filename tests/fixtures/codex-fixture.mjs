// Minimal local protocol peer for deterministic browser tests. Never launches a model.
import { createInterface } from 'node:readline'
import {
  appendFileSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
const audit = process.argv.includes('--audit')
if (audit)
  process.on('exit', () => appendFileSync('events', process.pid + ' exit\n'))
const emit = (frame) => console.log(JSON.stringify(frame))
const event = (method, params) => emit({ method, params })
const base = { threadId: 'abc', turnId: 't' }
const send = (id, method, params) =>
  emit({ id, method, params: { ...base, ...params } })
let opened = false
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line)
  if (audit && method)
    appendFileSync('events', process.pid + ' ' + method + '\n')
  if (method === 'initialized') continue
  if (id === 'approval') {
    if (result.decision !== 'decline') process.exit(9)
    send('question', 'item/tool/requestUserInput', {
      questions: [{ id: 'q', question: '选择审核版本', options: null }],
    })
    continue
  }
  if (id === 'question') {
    const text = result.answers.q.answers[0]
    event('item/agentMessage/delta', {
      ...base,
      itemId: 'a',
      delta: '已选择 ' + text,
    })
    continue
  }
  const ok = (data = {}) => emit({ id, result: data })
  switch (method) {
    case 'account/read':
      ok({
        account: {
          type: 'chatgpt',
          email: 'test@example.org',
          planType: 'test',
        },
      })
      break
    case 'account/rateLimits/read':
      ok({ rateLimits: {} })
      break
    case 'model/list':
      ok({
        data: [
          {
            model: 'mock',
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [{ reasoningEffort: 'high' }],
          },
        ],
      })
      break
    case 'thread/list':
      if (process.argv.includes('--history') && !params.cursor) {
        ok({
          data: [
            {
              id: 'desktop-only',
              cwd: params.cwd,
              preview: '[DSH 绘图上下文]\n\nDesktop',
              updatedAt: 5,
            },
          ],
          nextCursor: 'older',
        })
        break
      }
      ok({
        data: process.argv.includes('--history')
          ? [
              {
                id: 'abc',
                cwd: params.cwd,
                name: 'Desktop 续聊后改名',
                updatedAt: 3,
              },
              {
                id: 'old-review',
                cwd: params.cwd,
                name: '探十里店历史复核',
                updatedAt: 1,
              },
              {
                id: 'foreign-review',
                cwd: params.cwd + '-other',
                name: '其他项目复核',
                updatedAt: 2,
              },
            ]
          : [],
      })
      break
    case 'thread/read':
    case 'thread/resume': {
      if (method === 'thread/resume' && existsSync('busy')) {
        emit({ id, error: { message: 'thread already has an active writer' } })
        break
      }
      const turns =
        method === 'thread/resume' || params.includeTurns
          ? JSON.parse(readFileSync('turns.json', 'utf8'))
          : []
      ok({
        thread: {
          id: params.threadId,
          cwd: process.cwd(),
          turns,
          updatedAt: 1,
        },
        model: 'mock',
      })
      break
    }
    case 'thread/start':
      if (opened) process.exit(7)
      opened = true
      ok({ thread: { id: 'abc' } })
      break
    case 'turn/start':
      base.threadId = params.threadId
      writeFileSync(
        'turns.json',
        JSON.stringify([
          {
            id: 't',
            status: 'completed',
            items: [{ id: 'u', type: 'userMessage', content: params.input }],
          },
        ]),
      )
      if (audit && params.input[0].text === 'fail') {
        emit({ id, error: { message: 'turn rejected' } })
        break
      }
      if (audit && params.input[0].text === 'fast') {
        event('turn/started', { threadId: base.threadId, turn: { id: 't' } })
        event('turn/completed', {
          threadId: base.threadId,
          turn: { id: 't', status: 'completed' },
        })
        ok({ turn: { id: 't' } })
        break
      }
      ok({ turn: { id: 't' } })
      event('turn/started', { threadId: base.threadId, turn: { id: 't' } })
      event('item/completed', {
        ...base,
        item: { id: 'u', type: 'userMessage', content: params.input },
      })
      send('approval', 'item/commandExecution/requestApproval', {
        command: 'echo 42',
      })
      break
    case 'turn/interrupt':
      ok()
      event('turn/completed', {
        threadId: base.threadId,
        turn: { id: 't', status: 'interrupted' },
      })
      break
    default:
      ok()
  }
}

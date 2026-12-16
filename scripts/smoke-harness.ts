import { createServer } from 'node:http'
import { once } from 'node:events'
import {
  realpathSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { configuredHarness } from '@dsh/legacy-web/main/runtime/sdk'
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-sdk-')))
const project = join(tmp, 'project')
mkdirSync(project)
const root = join(tmp, '.local/share/dsh-ai-design/mock/runtime')
mkdirSync(root, { recursive: true })
const saved = process.env.HOME
process.env.HOME = tmp
let prompts = 0
const cancel = new AbortController()
let answered = false
const server = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  const payload = JSON.parse(body)
  const next = ++prompts
  if (body.includes('CANCEL_TEST')) {
    cancel.abort()
    return
  }
  if (next === 3) {
    const tool = {
      index: 0,
      id: 'call-question',
      type: 'function',
      function: {
        name: 'ask_user_question',
        arguments: JSON.stringify({
          questions: [
            {
              id: 'area',
              question: '测试范围',
              options: [{ label: 'Front' }, { label: 'Kitchen' }],
            },
          ],
        }),
      },
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const [delta, finish_reason] of [
      [{ role: 'assistant', tool_calls: [tool] }, null],
      [{}, 'tool_calls'],
    ]) {
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'question',
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: payload.model,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          '\n\n',
      )
    }
    res.end('data: [DONE]\n\n')
    return
  }
  const answer =
    next === 1
      ? 'OK_FIRST'
      : body.includes('OK_FIRST')
        ? 'OK_RESUME'
        : 'MISSING_HISTORY'
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const [delta, finish_reason] of [
    [{ role: 'assistant', content: answer }, null],
    [{}, 'stop'],
  ]) {
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'demo-' + next,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: payload.model,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  }
  res.end('data: [DONE]\n\n')
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  writeFileSync(join(root, 'api-key'), 'local-test')
  writeFileSync(
    join(root, 'route.yml'),
    `- id: llm-pi-ai
  config:
    providers:
      dsh-test:
        apiKeyEnv: DEEPSEEK_API_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${addr.port}/v1
        models:
          - id: dsh-test-model
            name: Test
            contextWindow: 128000
`,
  )
  const options = configuredHarness(
    { path: project, id: 'mock' },
    {
      DSH_HARNESS_PROJECT: project,
      DSH_HARNESS_SDK: process.env.DSH_HARNESS_SDK,
      DSH_HARNESS_PROVIDER: 'dsh-test',
      DSH_HARNESS_MODEL: 'dsh-test-model',
    },
  )
  assert(options && options.history.startsWith(tmp))
  await options.probe()
  console.log('SDK handshake OK')
  const sessionId = 'session-' + randomUUID().replaceAll('-', '')
  for (const resume of [false, true]) {
    const result = await options.run({
      sessionId,
      resume,
      signal: new AbortController().signal,
      text: 'Test ' + prompts,
      ask: async () => null,
      progress: console.log,
    })
    assert.equal(result, resume ? 'OK_RESUME' : 'OK_FIRST')
  }
  console.log('SDK local test passed, same native session across two processes')
  const base = {
    sessionId,
    resume: true,
    signal: new AbortController().signal,
    progress: console.log,
  }
  await options.run({
    ...base,
    text: 'Test question',
    ask: async (qs) => {
      answered = qs[0]?.id === 'area'
      return { area: 'Kitchen' }
    },
  })
  assert(answered, 'expected a real SDK question callback')
  console.log('SDK question OK')
  await assert.rejects(
    options.run({
      ...base,
      text: 'CANCEL_TEST',
      signal: cancel.signal,
      ask: async () => null,
    }),
  )
  assert(cancel.signal.aborted)
  console.log('SDK cancellation OK')
} finally {
  process.env.HOME = saved
  server.closeAllConnections()
  server.close()
  rmSync(tmp, { recursive: true, force: true })
}

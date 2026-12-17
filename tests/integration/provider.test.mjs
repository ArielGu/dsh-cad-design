import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import {
  mkdtempSync,
  rmSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  createProvider,
  userInput,
  refuse,
} from '../../bundles/dsh-ai-design/src/providers/codex.ts'
import { coordinator } from '../../bundles/dsh-ai-design/src/agents/dispatch.ts'

let dir
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-provider-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const profile = {
  model: 'test',
  effort: 'high',
  instructions: 'review',
  name: 'review',
}
function fake() {
  const calls = []
  let client, approval
  const opts = {
    create({ cwd, onRequest }) {
      approval = onRequest
      client = Object.assign(new EventEmitter(), {
        start: async () => {},
        stop: async () => {},
        async request(method, params) {
          calls.push({ method, params })
          if (method === 'account/read') return { account: { type: 'chatgpt' } }
          if (method.startsWith('thread/'))
            return {
              thread: { id: 'thread', cwd },
              model: 'test',
              reasoningEffort: 'high',
              sandbox: { type: 'readOnly', networkAccess: false },
              approvalPolicy: 'never',
            }
          if (method === 'turn/start') {
            client.emit('notification', {
              method: 'turn/started',
              params: { threadId: 'thread', turn: { id: 'turn' } },
            })
            return { turn: { id: 'turn' } }
          }
        },
      })
      return client
    },
  }
  const emit = (method, p) =>
    client.emit('notification', {
      method,
      params: { threadId: 'thread', turnId: 'turn', ...p },
    })
  function finish() {
    emit('item/agentMessage/delta', { threadId: 'other', delta: 'leak' })
    emit('item/agentMessage/delta', { turnId: 'stale', delta: 'leak' })
    for (const delta of ['A', 'B']) emit('item/agentMessage/delta', { delta })
    emit('item/completed', {
      item: { id: 'text', type: 'agentMessage', text: 'AB' },
    })
    emit('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  }
  const count = (m) => calls.filter((c) => c.method === m).length
  return {
    opts,
    finish,
    count,
    calls,
    approve: (method) => approval({ method }),
    ready: async (n = 1) =>
      vi.waitFor(() => expect(count('turn/start')).toBe(n)),
  }
}
const request = {
  scope: { session: 'main' },
  message: { id: 'm', text: 'hello' },
  profile,
}

test('selects genuine user text by producer identity, rejects ambiguous and unsupported content', () => {
  const message = {
    role: 'user',
    id: 'input',
    source: { kind: 'user' },
    content: [{ type: 'text', text: 'hello' }],
  }
  const reminder = { ...message, source: { kind: 'latest-reminder' } }
  expect(
    userInput([message, { role: 'assistant' }, message, reminder]),
  ).toEqual({ id: 'input', text: 'hello' })
  for (const rows of [
    [reminder],
    [message, message],
    [{ ...message, content: [{ type: 'image' }] }],
  ])
    expect(() => userInput(rows)).toThrow()
})
test('streams only the selected turn and resumes without replay after restart', async () => {
  const f = fake()
  const tokens = []
  const p = createProvider(dir, f.opts)
  const done = p.run({ ...request, delta: (t) => tokens.push(t) })
  await f.ready()
  await expect(p.run(request)).rejects.toThrow('busy')
  f.finish()
  expect((await done).answer).toBe('AB')
  expect(tokens).toEqual(['A', 'B'])
  const restarted = createProvider(dir, f.opts)
  expect((await restarted.run(request)).cached).toBe(true)
  await expect(
    restarted.run({ ...request, message: { id: 'm', text: 'changed' } }),
  ).rejects.toThrow()
  const next = restarted.run({
    ...request,
    message: { id: 'next', text: 'next' },
  })
  await f.ready(2)
  f.finish()
  await next
  expect(f.count('thread/start')).toBe(1)
  expect(f.count('thread/resume')).toBe(1)
  expect(
    f.calls.find((c) => c.method === 'thread/resume').params.threadId,
  ).toBe('thread')
  expect(f.count('turn/start')).toBe(2)
})
test.each([
  'cancel',
  'item/fileChange/requestApproval',
  'item/commandExecution/requestApproval',
  'item/permissions/requestApproval',
])('interrupts %s and refuses a replay', async (method) => {
  const f = fake()
  const p = createProvider(dir, f.opts)
  const c = new AbortController()
  const done = expect(p.run({ ...request, signal: c.signal })).rejects.toThrow()
  await f.ready()
  if (method === 'cancel') c.abort()
  else
    expect(await f.approve(method)).toEqual(
      method.includes('permissions')
        ? { permissions: {}, scope: 'turn' }
        : { decision: 'decline' },
    )
  await done
  expect(f.count('turn/interrupt')).toBe(1)
  await expect(p.run(request)).rejects.toThrow()
  expect(f.count('turn/start')).toBe(1)
  expect(() => refuse('other')).toThrow()
})
test('dispatches one independent review, omits paths and parent history, persists the handoff', async () => {
  const f = fake()
  const run = {
    key: 'run',
    version: 'sha',
    packVersion: '1',
    block: { stage: 'design', code: 'blocked' },
    stages: [{ id: 'design', status: 'pending' }],
    files: [{ id: 'f', slot: 'bundle', sha256: 'hash', path: 'private.dxf' }],
  }
  const options = {
    team: {
      skillHash: 'skill',
      packHash: 'pack',
      roles: [profile, { name: 'project-orchestrator' }],
      permissions: { tools: [] },
      stage: 'design',
      required: ['bundle'],
    },
    dir,
    provider: createProvider(dir, f.opts),
    project: 'p',
    session: 's',
    service: {
      snapshot: () => ({ run }),
      refresh: async () => {},
      file: vi.fn(async () => ({ file: run.files[0] })),
    },
    changed: () => {},
  }
  const dispatch = coordinator(options)
  const id = randomUUID()
  expect(dispatch.start(id, 'old')).toBe(false)
  expect(dispatch.start(id, 'sha')).toBe(true)
  expect(dispatch.start(id, 'sha')).toBe(true)
  await f.ready()
  expect(
    f.calls.find((c) => c.method === 'turn/start').params.input[0].text,
  ).not.toContain('private.dxf')
  f.finish()
  await vi.waitFor(() =>
    expect(dispatch.snapshot()?.recipient).toBe('project-orchestrator'),
  )
  expect(coordinator(options).start(id, 'sha')).toBe(true)
  expect(f.count('turn/start')).toBe(1)
  expect(f.count('thread/resume')).toBe(0)
  expect(options.service.file).toHaveBeenCalledExactlyOnceWith('f')
  expect(dispatch.snapshot().verification).toEqual([
    { slot: 'bundle', sha256: 'hash' },
  ])
  run.files[0].revision = 'v002'
  expect(dispatch.snapshot()).toBeNull()
  expect(dispatch.start(id, 'sha')).toBe(false)
  expect(f.count('turn/start')).toBe(1)
})

test('a crash leaves an interrupted review for inspection without redispatch', async () => {
  const run = {
    key: 'run',
    version: 'sha',
    block: { stage: 'design', code: 'blocked' },
    stages: [{ id: 'design', status: 'pending' }],
    files: [{ id: 'f', slot: 'bundle', sha256: 'hash' }],
  }
  const options = {
    team: {
      skillHash: 'skill',
      packHash: 'pack',
      roles: [profile, { name: 'project-orchestrator' }],
      permissions: { tools: [] },
      stage: 'design',
      required: ['bundle'],
    },
    dir,
    provider: { run: vi.fn() },
    project: 'p',
    session: 's',
    service: {
      snapshot: () => ({ run }),
      file: async () => ({ file: run.files[0] }),
      refresh: async () => {},
    },
    changed: () => {},
  }
  const id = randomUUID()
  const first = coordinator(options)
  expect(first.start(id, 'sha')).toBe(true)
  // Capture the on-disk state before the async verification completes.
  const path = join(
    dir,
    readdirSync(dir).find((name) => name.endsWith('.review.json')),
  )
  const running = readFileSync(path)
  await first.close()
  writeFileSync(path, running)
  const restored = coordinator(options)
  expect(restored.snapshot()).toMatchObject({
    status: 'interrupted',
    text: '',
  })
  expect(restored.start(id, 'sha')).toBe(false)
  expect(restored.start(randomUUID(), 'sha')).toBe(false)
  expect(options.provider.run).not.toHaveBeenCalled()
})

function bundleJob() {
  const run = {
    key: 'key',
    version: 'v',
    block: { stage: 'design', code: 'blocked' },
    stages: [{ id: 'design', status: 'pending' }],
    files: [{ id: 'f', slot: 'input', sha256: 'sha' }],
  }
  const response = Promise.withResolvers()
  const launched = Promise.withResolvers()
  const provider = {
    run: vi.fn(async ({ onThread, onTurn, signal }) => {
      onThread({ id: 'thread' })
      onTurn('turn')
      launched.resolve(signal)
      await response.promise
      return { answer: 'opinion', threadId: 'thread', turnId: 'turn' }
    }),
  }
  const options = {
    dir,
    project: 'p',
    session: 's',
    provider,
    changed() {},
    team: {
      skillHash: 'skill',
      packHash: 'pack',
      roles: [profile, { name: 'project-orchestrator' }],
      stage: 'design',
      required: ['input'],
      permissions: { tools: [] },
    },
    service: {
      refresh: async () => {},
      snapshot: () => ({ run }),
      file: async () => ({ file: run.files[0] }),
    },
  }
  const dispatch = coordinator(options)
  const controller = new AbortController()
  const ask = (d = dispatch, extra = {}) =>
    d.requestReview(
      { stage: 'design', version: 'v', ...extra },
      controller.signal,
      'call',
      () => true,
    )
  return {
    run,
    ask,
    controller,
    dispatch,
    provider,
    launched: launched.promise,
    finish: () => response.resolve(),
    restore: () => coordinator(options),
  }
}

test('one request for the agent, panel, concurrent tools and restored session', async () => {
  const f = bundleJob()
  await expect(f.ask(f.dispatch, { role: 'generation' })).rejects.toThrow()
  await expect(f.ask(f.dispatch, { version: 'old' })).rejects.toThrow()
  const first = f.ask()
  await f.launched
  const pending = f.dispatch.snapshot()
  expect(pending).toMatchObject({
    status: 'running',
    origin: 'agent',
    threadId: 'thread',
    turnId: 'turn',
  })
  expect(f.dispatch.start(pending.request, 'v')).toBe(true)
  const duplicate = f.ask()
  f.finish()
  const result = await first
  expect(result).toMatchObject({ opinion: 'opinion', reused: false })
  expect(await duplicate).toEqual({ ...result, reused: true })
  expect(await f.ask(f.restore())).toEqual({ ...result, reused: true })
  expect(f.provider.run).toHaveBeenCalledTimes(1)
})
test('abort reaches Codex and a late result is never presented or replayed', async () => {
  const f = bundleJob()
  const done = f.ask()
  const signal = await f.launched
  f.controller.abort()
  expect(signal.aborted).toBe(true)
  f.finish()
  await expect(done).rejects.toThrow()
  expect(f.restore().snapshot()).toMatchObject({
    status: 'cancelled',
    text: '',
  })
})
test('invalidated input suppresses late opinions', async () => {
  const f = bundleJob()
  const done = f.ask()
  await f.launched
  f.run.files[0].sha256 = 'new'
  f.finish()
  await expect(done).rejects.toThrow()
  expect(f.restore().snapshot()).toBeNull()
})
test('missing Codex account cannot start a thread', async () => {
  const call = vi.fn(async () => ({ account: null }))
  const provider = createProvider(dir, {
    create: () => ({
      start: async () => {},
      stop: async () => {},
      request: call,
    }),
  })
  await expect(provider.run(request)).rejects.toThrow('ChatGPT required')
  expect(call).toHaveBeenCalledTimes(1)
})

test('revoked session cannot receive or cache a review that finishes late', async () => {
  const f = bundleJob()
  let allowed = true
  const result = f.dispatch.requestReview(
    { stage: 'design', version: 'v' },
    f.controller.signal,
    'call',
    () => allowed,
  )
  await f.launched
  allowed = false
  f.finish()
  await expect(result).rejects.toThrow()
  expect(f.restore().snapshot()).toMatchObject({ status: 'failed', text: '' })
})

test('cancelling an observer does not abort a panel-owned review', async () => {
  const f = bundleJob()
  f.dispatch.start(randomUUID(), 'v')
  const signal = await f.launched
  const join = f.ask()
  await new Promise((resolve) => setImmediate(resolve))
  f.controller.abort()
  await expect(join).rejects.toThrow()
  expect(signal.aborted).toBe(false)
  f.finish()
  await vi.waitFor(() => expect(f.dispatch.snapshot().status).toBe('completed'))
})

test('a different session or profile never resumes an existing review', async () => {
  const f = fake()
  const provider = createProvider(dir, f.opts)
  for (const [i, input] of [
    request,
    { ...request, scope: { session: 'second' } },
    { ...request, profile: { ...profile, instructions: 'other' } },
  ].entries()) {
    const pending = provider.run(input)
    await f.ready(i + 1)
    f.finish()
    await pending
  }
  expect(f.count('thread/start')).toBe(3)
  expect(f.count('thread/resume')).toBe(0)
})
test('a cached result must belong to the persisted thread', async () => {
  const f = fake()
  const provider = createProvider(dir, f.opts)
  const pending = provider.run(request)
  await f.ready()
  f.finish()
  await pending
  const file = join(
    dir,
    readdirSync(dir).find((name) => name.endsWith('.json')),
  )
  const record = JSON.parse(readFileSync(file))
  record.threadId = 'foreign'
  writeFileSync(file, JSON.stringify(record))
  await expect(provider.run(request)).rejects.toThrow(/cached thread/)
  expect(f.count('turn/start')).toBe(1)
})

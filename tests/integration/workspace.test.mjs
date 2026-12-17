import { test, expect, vi, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest } from '@dsh/server'
import { workspaceConfig } from '../../scripts/start.mjs'
import { mountReview } from '../../bundles/dsh-ai-design/src/server/routes.ts'
vi.mock('@dsh/server', async (importOriginal) => ({
  ...(await importOriginal()),
  openReview: async (config) => ({
    snapshot: () => ({ run: config.pin }),
    close: async () => {},
  }),
}))
const basePin = {
  drawing: 'ceiling_layout',
  store: 'shop',
  pack: 'pack',
  packHash: digest('pack'),
  packVersion: '1',
  version: digest('a'),
}
let dir
afterEach(async () => {
  vi.unstubAllEnvs()
  if (dir) await rm(dir, { recursive: true, force: true })
})
test('catalog rejects duplicate Runs, mixed origins and unsafe workspace names', async () => {
  dir = await mkdtemp(join(tmpdir(), 'catalog-'))
  const write = (name, data) => writeFile(join(dir, name), JSON.stringify(data))
  const path = join(dir, 'workspace.json')
  const item = { source: '.', pin: { ...basePin, task: 'task', run: 'a' } }
  await write('a.json', item)
  const config = { name: 'store-plans', runs: ['a.json', 'b.json'] }
  await write('workspace.json', config)
  await write('b.json', item)
  await expect(workspaceConfig(path)).rejects.toThrow()
  item.pin.run = 'b'
  await write('b.json', { ...item, source: '..' })
  await expect(workspaceConfig(path)).rejects.toThrow()
  await write('b.json', item)
  expect(
    (await workspaceConfig(path)).workspace.pins.map((p) => p.run),
  ).toEqual(['a', 'b'])
  await write('workspace.json', { ...config, name: '../outside' })
  await expect(workspaceConfig(path)).rejects.toThrow()
})
test('Run binding is durable across manifest versions but authorization belongs to the live owner stream', async () => {
  dir = await mkdtemp(join(tmpdir(), 'workspace-'))
  vi.stubEnv('DSH_REVIEW', dir)
  vi.stubEnv('DSH_DRAWING_WORKSPACE', dir)
  const entries = ['a', 'b'].map((run) => ({
    source: dir,
    root: dir,
    workspacePath: dir,
    project: digest(dir),
    keyHash: digest('secret'),
    pin: { ...basePin, task: 'task', run, version: digest(run) },
    production: {},
    metadata: {},
  }))
  await writeFile(join(dir, 'projects.json'), JSON.stringify(entries))
  const ids = ['one', 'two']
  const create = vi.fn(async () => ({ sessionId: ids.shift() }))
  async function start() {
    const listeners = {},
      closed = {},
      cancel = vi.fn()
    let handle, resolve
    const ctx = {
      webServer: {
        getOrigin: () => 'http://localhost',
        register: (r) => {
          handle = r.handler
          return () => {}
        },
      },
      workspaceRegistry: {
        create: async () => ({ id: 'w', sessionIds: ['one', 'two'] }),
        archivedSessionIds: [],
      },
      on: (name, fn) => (listeners[name] = fn),
      agents: {
        get: (id) => ({ status: 'running', cancel: () => cancel(id) }),
      },
      sessionController: { create, rename: vi.fn() },
      sessions: { get: () => true },
      effect: (f) => f(),
    }
    await mountReview(
      ctx,
      (r) => (resolve = r),
      () => true,
      null,
      () => ({ snapshot: () => null, close() {} }),
    )
    const other = {
      id: 'other',
      signal: new AbortController().signal,
      principal: { kind: 'owner' },
    }
    const peer = {
      id: 'p',
      signal: new AbortController().signal,
      principal: { kind: 'owner' },
    }
    async function request(
      session,
      task,
      events = false,
      key = 'secret',
      viewer = peer,
      action = 'bind',
    ) {
      let status = 200,
        body
      await handle(
        {
          method: events ? 'GET' : 'POST',
          url:
            '/drawing/' +
            (events ? 'events' : action) +
            '?session=' +
            session +
            (task ? '&task=' + task : ''),
          headers: {
            host: 'localhost',
            origin: 'http://localhost',
            'sec-fetch-site': 'same-origin',
            'x-review-key': key,
          },
        },
        {
          setHeader() {},
          writeHead: (s) => (status = s),
          end: (data) => (body = data && JSON.parse(data)),
          once(event, fn) {
            closed[viewer.id + session] = fn
          },
          write() {},
        },
        viewer,
      )
      return { status, body }
    }
    return { resolve, request, listeners, closed, cancel, other }
  }
  const first = await start()
  const [a, b] = (await first.request('one')).body.tasks
  expect((await first.request('one', a.id, false, 'wrong')).status).toBe(403)
  expect(create).toHaveBeenCalledTimes(2)
  expect(create).toHaveBeenCalledWith({
    workspaceId: 'w',
    agentPreset: 'project-orchestrator',
  })
  expect((await first.request('one', a.id)).body.session).toBe('one')
  const switchTask = (task, viewer) =>
    first.request('one', task, false, '', viewer, 'switch')
  expect((await switchTask(b.id, first.other)).status).toBe(403)
  expect((await switchTask('unknown')).status).toBe(403)
  expect((await switchTask()).body.tasks).toEqual([a, b])
  expect((await switchTask(b.id)).body.session).toBe('two')
  expect(create).toHaveBeenCalledTimes(2)
  await first.request('two', b.id)
  expect(first.resolve('one')).toBeUndefined()
  await first.request('one', null, true)
  await first.request('two', null, true)
  expect(first.resolve('two').pin.run).toBe('b')
  await first.resolve('one').rebind({ version: digest('new') })
  const one = first.resolve('one'),
    two = first.resolve('two')
  await first.request('one', a.id, false, 'secret', first.other)
  await first.request('one', null, true, 'secret', first.other)
  first.closed.otherone()
  await new Promise((resolve) => setTimeout(resolve, 410))
  expect(first.resolve('one')).toBe(one)
  expect(one.controller.signal.aborted).toBe(false)
  expect(first.cancel).not.toHaveBeenCalled()
  const turn = new AbortController()
  first.listeners['agent/pre-step'](
    { agent: { id: 'one' }, signal: turn.signal },
    () => {},
  )
  turn.abort()
  expect(one.controller.signal.aborted).toBe(true)
  expect(two.controller.signal.aborted).toBe(false)
  first.listeners['workspace/session-stop']({ sessionId: 'two' })
  expect(two.controller.signal.aborted).toBe(true)
  expect(first.cancel).toHaveBeenCalledWith('two')
  const second = await start()
  expect(create).toHaveBeenCalledTimes(2)
  expect(second.resolve('one')).toBeUndefined()
  expect((await second.request('one', null, true)).status).toBe(403)
  expect((await second.request('two', a.id)).body.session).toBe('one')
  await second.request('one', null, true)
  expect(second.resolve('one').pin.version).toBe(digest('new'))
  expect(second.resolve('two')).toBeUndefined()
})

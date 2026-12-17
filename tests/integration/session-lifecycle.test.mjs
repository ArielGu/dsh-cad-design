import { test, expect, vi, afterEach } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { uv } from '../../packages/drawing-executor/src/process.mjs'
import {
  sessionLifecycle,
  withSession,
} from '../../bundles/dsh-ai-design/src/runtime/lifecycle.ts'

function fixture() {
  const events = {},
    cancel = vi.fn()
  let dispose
  const host = {
    agents: { get: (id) => ({ status: 'running', cancel: () => cancel(id) }) },
    on: (name, fn) => (events[name] = fn),
    effect: (fn) => {
      dispose = fn()
    },
  }
  const sessions = new Map(
    ['a', 'b'].map((id) => [
      id,
      { controller: new AbortController(), flow: { close: vi.fn() } },
    ]),
  )
  const lifecycle = sessionLifecycle(host, sessions)
  function begin(id) {
    const turn = new AbortController()
    events['agent/pre-step']({ agent: { id }, signal: turn.signal }, () => {})
    return turn
  }
  return {
    a: sessions.get('a'),
    b: sessions.get('b'),
    events,
    begin,
    cancel,
    dispose,
    lifecycle,
  }
}
afterEach(() => vi.useRealTimers())
test('stale native abort and reconnect do not cancel the next turn', () => {
  vi.useFakeTimers()
  const { a, b, begin, cancel, lifecycle } = fixture()
  const prior = begin('a')
  const current = begin('a')
  prior.abort()
  expect(a.controller.signal.aborted).toBe(false)
  lifecycle.disconnect('a')
  vi.advanceTimersByTime(200)
  lifecycle.reconnect('a')
  vi.advanceTimersByTime(500)
  expect(cancel).not.toHaveBeenCalled()
  lifecycle.disconnect('a')
  vi.advanceTimersByTime(350)
  current.abort()
  expect(cancel.mock.calls).toEqual([['a']])
  expect(a.controller.signal.aborted).toBe(true)
  expect(a.flow.close).toHaveBeenCalledTimes(1)
  begin('a')
  expect(a.controller.signal.aborted).toBe(false)
  expect(b.controller.signal.aborted).toBe(false)
})
test('shutdown waits for active tool cleanup, even if native cancellation was already requested', async () => {
  const { a, begin, dispose } = fixture()
  const turn = begin('a')
  const gate = Promise.withResolvers()
  const pending = withSession(a, turn.signal, () => gate.promise)
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  turn.abort()
  const drained = vi.fn()
  const done = dispose().then(drained)
  await Promise.resolve()
  expect(drained).not.toHaveBeenCalled()
  gate.resolve('late')
  await Promise.all([rejected, done])
  expect(drained).toHaveBeenCalledOnce()
})
test('disposing a single session terminates its uv, Python and spawned child', async () => {
  const root = await mkdtemp(join(tmpdir(), 'drawing-lifecycle-'))
  const { begin, events, a, b, cancel, dispose } = fixture()
  begin('a')
  const script = `import os,subprocess,sys,time,json
child=subprocess.Popen([sys.executable,'-c','import time;time.sleep(30)'])
with open('pids','w') as f:json.dump([os.getpid(),child.pid],f)
time.sleep(30)`
  const result = withSession(a, new AbortController().signal, (signal) =>
    uv(root, ['run', '--no-project', 'python', '-c', script], {
      signal,
      timeout: 15000,
    }),
  ).catch((e) => e)
  try {
    const pids = await vi.waitFor(
      async () => JSON.parse(await readFile(join(root, 'pids'), 'utf8')),
      { timeout: 6500 },
    )
    events['session/disposed']({ id: 'a' })
    expect(a.controller.signal.aborted).toBe(true)
    expect(b.controller.signal.aborted).toBe(false)
    expect(cancel.mock.calls).toEqual([['a']])
    expect((await result).message).toBe('cancelled')
    await vi.waitFor(
      () => {
        for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow()
      },
      { timeout: 2500 },
    )
  } finally {
    await dispose()
    await rm(root, { recursive: true, force: true })
  }
}, 18000)

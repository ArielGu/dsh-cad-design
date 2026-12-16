import { ThreadIndex } from '@dsh/legacy-web/main/sessions/thread-index'
import { test, expect, vi } from 'vitest'
import { join, resolve } from 'node:path'
import { writeFileSync, readFileSync, rmSync } from 'node:fs'
import { CodexRuntime } from '@dsh/legacy-web/main/runtime/codex'
import { root } from '../fixtures/workflow'

test('read-only open, writer contention, resume, early completion and interrupt', async () => {
  const runtime = new CodexRuntime(root, () => {}, {
    indexDir: root,
    command: process.execPath,
    args: [resolve('tests/fixtures/codex-fixture.mjs'), '--audit'],
  })
  const events = () =>
    readFileSync(join(root, 'events'), 'utf8').trim().split('\n')
  const calls = (method: string) =>
    events()
      .filter((s) => s.endsWith(' ' + method))
      .map((s) => s.split(' ')[0])
  const send = {
    type: 'send',
    text: 'fast',
    model: 'mock',
    effort: 'high',
  } as const
  try {
    await runtime.start()
    const { id } = await runtime.execute(send)
    expect(id).toBe('abc')
    const first = calls('thread/start')[0]
    await vi.waitFor(() => expect(calls('exit')).toContain(first))
    expect(runtime.state.chats[0].turn).toBeUndefined()
    const resume = { ...send, id }
    writeFileSync(join(root, 'busy'), '')
    await runtime.execute({ type: 'open', id: id! })
    expect(runtime.state.chats[0].messages?.[0].text).toBe('fast')
    expect(calls('thread/resume')).toEqual([])
    await expect(runtime.execute(resume)).rejects.toThrow('占用')
    expect(calls('turn/start')).toEqual([first])
    rmSync(join(root, 'busy'))
    await expect(runtime.execute({ ...resume, text: 'fail' })).rejects.toThrow(
      'turn rejected',
    )
    await vi.waitFor(() =>
      expect(calls('exit')).toContain(calls('turn/start')[1]),
    )
    await runtime.execute({ ...resume, text: 'approval' })
    await vi.waitFor(() => expect(runtime.state.pending).toHaveLength(1))
    const writer = calls('turn/start')[2]
    expect(calls('exit')).not.toContain(writer)
    expect(calls('thread/start')).toHaveLength(1)
    expect(calls('thread/resume').at(-1)).toBe(writer)
    await runtime.execute({ type: 'stop', id: id!, turn: 't' })
    await vi.waitFor(() => expect(calls('exit')).toContain(writer))
    expect(runtime.state.pending).toHaveLength(0)
    expect(runtime.state.status).toBe('ready')
  } finally {
    await runtime.stop()
  }
}, 20000)

test('finishing one thread preserves the other writer and pending approval', async () => {
  new ThreadIndex(root, root).record('old-review')
  const runtime = new CodexRuntime(root, () => {}, {
    indexDir: root,
    command: process.execPath,
    args: [resolve('tests/fixtures/codex-fixture.mjs'), '--audit', '--history'],
  })
  const send = {
    type: 'send',
    text: 'approval',
    model: 'mock',
    effort: 'high',
  } as const
  try {
    await runtime.start()
    await runtime.execute(send)
    await vi.waitFor(() => expect(runtime.state.pending).toHaveLength(1))
    await runtime.execute({ ...send, id: 'old-review' })
    await vi.waitFor(() => expect(runtime.state.pending).toHaveLength(2))
    await runtime.execute({ type: 'stop', id: 'abc', turn: 't' })
    await vi.waitFor(() =>
      expect(runtime.state.pending.map((p) => p.thread)).toEqual([
        'old-review',
      ]),
    )
    await runtime.execute({
      type: 'reply',
      id: runtime.state.pending[0].id,
      allow: false,
    })
    await vi.waitFor(() =>
      expect(runtime.state.pending[0]?.questions?.[0].id).toBe('q'),
    )
    await runtime.execute({ type: 'stop', id: 'old-review', turn: 't' })
    await vi.waitFor(() => expect(runtime.state.pending).toHaveLength(0))
  } finally {
    await runtime.stop()
  }
}, 20000)

test('only DSH-created threads survive restart, even after Desktop renames them', async () => {
  const create = () =>
    new CodexRuntime(root, () => {}, {
      indexDir: root,
      command: process.execPath,
      args: [
        resolve('tests/fixtures/codex-fixture.mjs'),
        '--audit',
        '--history',
      ],
    })
  const first = create()
  const send = {
    type: 'send',
    text: 'fast',
    model: 'mock',
    effort: 'high',
  } as const
  try {
    await first.start()
    expect(first.state.chats).toEqual([])
    await first.execute(send)
    await vi.waitFor(() => expect(first.state.chats[0].turn).toBeUndefined())
  } finally {
    await first.stop()
  }
  const restored = create()
  try {
    await restored.start()
    expect(restored.state.chats.map((c) => [c.id, c.title])).toEqual([
      ['abc', 'Desktop 续聊后改名'],
    ])
    expect(restored.state.more).toBe(false)
    expect(new ThreadIndex(root + '-other', root).ids().size).toBe(0)
    await expect(
      restored.execute({ type: 'open', id: 'desktop-only' }),
    ).rejects.toThrow('找不到')
    await expect(
      restored.execute({ ...send, id: 'desktop-only' }),
    ).rejects.toThrow('找不到')
    await restored.execute({ type: 'open', id: 'abc' })
    expect(restored.state.chats[0].messages?.[0].text).toBe('fast')
  } finally {
    await restored.stop()
  }
}, 20000)

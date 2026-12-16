import { afterEach, describe, test, expect, vi } from 'vitest'
import type { DshClient, Action } from '@dsh/shared/contracts/client'
import type { Snapshot } from '@dsh/shared/types/workspace'
import { webClient } from '@dsh/legacy-web/renderer/platform/web'

afterEach(() => vi.unstubAllGlobals())

// The same public interface drives both a transport-free host and browser code.
describe.each(['memory', 'web'])('%s client contract', (mode) => {
  test('keeps subscription lifecycle separate from commands', async () => {
    const calls: Action[] = []
    const listeners = new Set<(s: Snapshot) => void>()
    const projects = [{ id: 'p', path: '/example', name: 'example' }]
    const memory: DshClient = {
      artifactUrl: (_, id) => 'memory:' + id,
      projects: async () => projects,
      execute: async (_, a) => {
        calls.push(a)
        return a.type === 'send' ? { id: 'c' } : {}
      },
      subscribe: (_, fn) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
    }
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (path === '/api/projects') return Response.json(projects)
      expect(path).toBe('/api/p/action')
      expect(init.method).toBe('POST')
      return Response.json(
        await memory.execute('p', JSON.parse(String(init.body))),
      )
    })
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage?: (e: { data: string }) => void
        close: () => void
        constructor(path: string) {
          expect(path).toBe('/api/p/events')
          this.close = memory.subscribe(
            'p',
            (s) => this.onmessage?.({ data: JSON.stringify(s) }),
            () => {},
          )
        }
      },
    )
    const c = mode === 'web' ? webClient : memory
    expect(await c.projects()).toEqual(projects)
    const receive = vi.fn()
    const off = c.subscribe('p', receive, vi.fn())
    const { id } = await c.execute('p', {
      type: 'send',
      text: 'test',
      model: 'demo',
      effort: 'high',
    })
    expect(id).toBe('c')
    const snapshot: Snapshot = {
      revision: 1,
      status: 'ready',
      more: false,
      chats: [],
      models: [],
      pending: [],
    }
    listeners.forEach((fn) => fn(snapshot))
    expect(receive).toHaveBeenCalledWith(snapshot)
    await c.execute('p', { type: 'reply', id: 'approval', allow: false })
    await c.execute('p', { type: 'stop', id: 'c', turn: 't' })
    off()
    expect(listeners.size).toBe(0)
    expect(calls.map((a) => a.type)).toEqual(['send', 'reply', 'stop'])
  })
})

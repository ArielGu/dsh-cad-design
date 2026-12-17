import type { LifecycleHost, SessionEntry } from './host.ts'

// A tool may still be settling after DSH has stopped its parent turn.
// Release listeners and await outstanding work when the plugin is disposed.
const running = new WeakMap<SessionEntry, Set<Promise<unknown>>>()
export async function withSession<T>(
  entry: SessionEntry,
  caller: AbortSignal,
  action: (signal: AbortSignal) => Promise<T>,
) {
  const signal = AbortSignal.any([caller, entry.controller.signal])
  signal.throwIfAborted()
  const pending = running.get(entry) ?? new Set<Promise<unknown>>()
  running.set(entry, pending)
  const result = action(signal)
  pending.add(result)
  try {
    const value = await result
    signal.throwIfAborted()
    return value
  } finally {
    pending.delete(result)
  }
}

export function sessionLifecycle(
  ctx: LifecycleHost,
  sessions: Map<string, SessionEntry>,
) {
  const turns = new Map<string, { signal: AbortSignal; detach: () => void }>()
  const timers = new Map<string, NodeJS.Timeout>()
  let disposed = false
  function reconnect(id: string) {
    clearTimeout(timers.get(id))
    timers.delete(id)
  }
  function stop(id: string, cancelAgent = true) {
    const entry = sessions.get(id)
    if (!entry) return
    reconnect(id)
    const turn = turns.get(id)
    turn?.detach()
    turns.delete(id)
    if (entry.controller.signal.aborted) return
    entry.controller.abort()
    entry.flow?.close()
    const review = entry.agent?.snapshot()
    if (review?.request) entry.agent?.cancel(review.request)
    if (cancelAgent) {
      const agent = ctx.agents.get(id)
      if (agent?.status === 'running') agent.cancel({ kind: 'user' })
    }
  }
  ctx.on('workspace/session-stop', ({ sessionId }) => stop(sessionId))
  ctx.on('session/disposed', ({ id }) => stop(id))
  ctx.on('agent/disposed', ({ id }) => stop(id, false))
  ctx.on('agent/pre-step', ({ agent: { id }, signal }, next) => {
    const entry = sessions.get(id)
    const old = turns.get(id)
    if (!disposed && entry && old?.signal !== signal) {
      old?.detach()
      if (entry.controller.signal.aborted)
        entry.controller = new AbortController()
      const cancel = () => {
        if (turns.get(id)?.signal === signal) stop(id, false)
      }
      turns.set(id, {
        signal,
        detach: () => signal.removeEventListener('abort', cancel),
      })
      if (signal.aborted) cancel()
      else signal.addEventListener('abort', cancel, { once: true })
    }
    return next()
  })
  ctx.effect(
    () => async () => {
      disposed = true
      for (const id of sessions.keys()) stop(id)
      await Promise.allSettled(
        [...sessions.values()].flatMap((entry) => [
          ...(running.get(entry) ?? []),
        ]),
      )
    },
    'drawing session termination',
  )
  return {
    reconnect,
    disconnect(id: string) {
      if (disposed) return
      reconnect(id)
      timers.set(
        id,
        setTimeout(() => stop(id), 350),
      )
    },
  }
}

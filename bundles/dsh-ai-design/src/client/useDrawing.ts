import { useEffect, useReducer, useState } from 'react'
import type { Progress, Service } from '../runtime/host'
import type { ReviewJob } from './Actions'
import type { DeliveryState } from './Delivery'

type Snapshot = ReturnType<Service['snapshot']> & {
  session: string
  workspace?: string
  progress?: Progress | null
  delivery?: DeliveryState
  testRun: boolean
  codex: boolean
  review?: ReviewJob | null
}
type Stream =
  | { state: 'connecting' | 'offline' | 'unbound' | 'replaced' }
  | { state: 'online'; data: Snapshot }

export function useDrawing(session: string) {
  const query = '?session=' + encodeURIComponent(session)
  const [stream, set] = useState<Stream>({ state: 'connecting' })
  const [attempt, retry] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let closed = false,
      failures = 0,
      connected = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let source: EventSource
    set({ state: 'connecting' })
    function connect() {
      const events = (source = new EventSource('/drawing/events' + query))
      const current = () =>
        !closed && source === events && events.readyState !== EventSource.CLOSED
      events.onmessage = (e) => {
        if (!current()) return
        const data: Snapshot = JSON.parse(e.data)
        if (data.session !== session) return
        connected = true
        failures = 0
        set({ state: 'online', data })
      }
      events.addEventListener('replaced', () => {
        if (!current()) return
        events.close()
        set({ state: 'replaced' })
      })
      events.onerror = () => {
        if (closed || source !== events) return
        const refused = events.readyState === EventSource.CLOSED
        events.close()
        if (refused && (!connected || failures >= 3))
          return set({ state: 'unbound' })
        set({ state: 'offline' })
        // Retry the read stream only. Never replay a decision or model call.
        timer = setTimeout(connect, Math.min(80 * 2 ** failures++, 5000))
      }
    }
    connect()
    return () => {
      closed = true
      clearTimeout(timer)
      source.close()
    }
  }, [query, attempt, session])
  return { stream, query, retry }
}

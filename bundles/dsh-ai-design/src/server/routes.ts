import { digest } from '@dsh/server'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  ReviewHost,
  ResolveSession,
  Sandbox,
  Peer,
  SessionEntry,
  Production,
} from '../runtime/host.ts'
import { openWorkspace } from '../runtime/workspace.ts'
import { bindSession } from '../runtime/session.ts'
interface Stream {
  entry: SessionEntry
  peer: Peer
  send(): void
  close(): void
  replace(): void
}
const codex = !!process.env.DSH_CODEX_HOME
export const inject = [
  'webServer',
  'sessions',
  ...(process.env.DSH_DRAWING_WORKSPACE
    ? ['workspaceRegistry', 'sessionController', 'agents']
    : []),
  ...(codex ? ['drawingAgents'] : []),
]

export function apply(ctx: ReviewHost) {
  return mountReview(ctx)
}

export async function mountReview(
  ctx: ReviewHost,
  register?: (resolve: ResolveSession) => void,
  canDelegate: (session: string) => boolean = () => true,
  testRun?: Sandbox,
  production?: Production,
) {
  if (production && (codex || testRun)) throw Error('正式出图配置无效')
  const origin = ctx.webServer.getOrigin()
  const peers = new WeakMap<Peer, Set<SessionEntry>>()
  const streams = new Map<string, Stream>()
  function publish(entry: SessionEntry) {
    for (const stream of streams.values())
      if (stream.entry === entry) stream.send()
  }
  const { workspace, sessions, projects, lifecycle, belongs, ready, connect } =
    await openWorkspace(ctx, publish, production)
  function authorize(peer: Peer, session: string) {
    const entry = sessions.get(session)
    if (
      entry &&
      peers.get(peer)?.has(entry) &&
      belongs(session) &&
      !peer.signal.aborted &&
      ctx.sessions.get(session)
    )
      return entry
  }
  async function handler(
    req: IncomingMessage,
    res: ServerResponse,
    peer: Peer,
  ) {
    const header = (name: string) => {
      const value = req.headers[name]
      return typeof value === 'string' ? value : ''
    }
    res.setHeader('Cache-Control', 'no-store, no-transform')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const fail = (status: number) => {
      res.writeHead(status)
      res.end()
    }
    const json = (value: unknown) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(value))
    }
    if (
      !peer ||
      peer.signal.aborted ||
      peer.principal.kind !== 'owner' ||
      req.headers.host !== new URL(origin).host ||
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      ((req.method === 'POST' || req.headers.origin) &&
        req.headers.origin !== origin)
    )
      return fail(403)
    try {
      await ready
    } catch {
      return fail(503)
    }
    const { pathname, searchParams } = new URL(req.url ?? '/', origin)
    const session = searchParams.get('session') ?? ''
    if (!session || !ctx.sessions.get(session)) return fail(403)
    if (
      (pathname === '/drawing/bind' || pathname === '/drawing/switch') &&
      req.method === 'POST'
    ) {
      // Only a bound owner can reuse the current workspace grant.
      const switching = pathname === '/drawing/switch'
      const current =
        switching && workspace ? authorize(peer, session) : undefined
      if (switching && !current) return fail(403)
      const hash = current?.keyHash ?? digest(header('x-review-key'))
      const selected = searchParams.get('task')
      if (workspace && !selected) {
        const tasks = [...projects]
          .filter(
            ([, v]) => v.keyHash === hash && v.session && belongs(v.session),
          )
          .map(([id, v]) => ({
            id,
            run: v.pin.run,
            task: v.pin.task,
            session: v.session,
          }))
        if (!tasks.length) return fail(403)
        return json({
          workspaceId: workspace.id,
          title: workspace.title,
          tasks,
        })
      }
      const entry = projects.get(workspace ? (selected ?? '') : hash)
      const allowed = peers.get(peer) ?? new Set()
      if (
        !entry ||
        entry.keyHash !== hash ||
        (!workspace && allowed.size && !allowed.has(entry))
      )
        return fail(403)
      if (workspace && (!entry.session || !belongs(entry.session)))
        return fail(409)
      if (!entry.session) {
        if (sessions.has(session)) return fail(409)
        bindSession(entry, session, sessions)
      }
      connect(entry)
      allowed.add(entry)
      peers.set(peer, allowed)
      return json({ session: entry.session })
    }
    const entry = authorize(peer, session)
    if (!entry) return fail(403)
    const snapshot = () => ({
      session,
      ...entry.service.snapshot(),
      progress: entry.progress,
      workspace: workspace?.title,
      delivery:
        canDelegate(session) && entry.flow
          ? (entry.flow.snapshot() ?? { status: 'idle' })
          : undefined,
      testRun: !!testRun && canDelegate(session),
      codex: codex && canDelegate(session),
      review: entry.agent?.snapshot(),
    })
    if (
      entry.agent &&
      req.method === 'POST' &&
      pathname === '/drawing/review'
    ) {
      await entry.service.refresh()
      if (!authorize(peer, session) || !canDelegate(session)) return fail(403)
      if (!entry.agent.start(header('x-request-id'), header('x-input-version')))
        return fail(409)
      return json({ accepted: true })
    }
    if (
      entry.agent &&
      req.method === 'POST' &&
      pathname === '/drawing/cancel'
    ) {
      if (!canDelegate(session)) return fail(403)
      if (!entry.agent.cancel(header('x-request-id'))) return fail(409)
      return json({ accepted: true })
    }
    if (entry.flow && pathname === '/drawing/confirmation') {
      if (!canDelegate(session)) return fail(403)
      if (req.method === 'GET') {
        const image = entry.flow.preview(searchParams.get('request'))
        if (!image) return fail(409)
        res.setHeader('Content-Type', 'image/png')
        return res.end(image)
      }
      if (req.method !== 'POST') return fail(405)
      if (
        !entry.flow.decide(
          header('x-request-id'),
          header('x-input-version'),
          header('x-candidate'),
          header('x-action'),
        )
      )
        return fail(409)
      return json({ accepted: true })
    }
    if (testRun && pathname === '/drawing/test' && req.method === 'POST') {
      if (!canDelegate(session)) return fail(403)
      const action = header('x-action'),
        candidate = header('x-candidate')
      const args = {
        version: header('x-input-version'),
        ...(candidate ? { candidate } : {}),
      }
      try {
        if (action === 'approve') {
          if (args.version !== entry.pin.version) return fail(409)
          await testRun.approve(session, candidate)
          return json({ status: 'accepted' })
        }
        const invoke = testRun.panel({ session, role: 'project-orchestrator' })
        return json(
          await invoke(action, args, header('x-request-id'), peer.signal),
        )
      } catch {
        return fail(409)
      }
    }
    if (pathname === '/drawing/refresh' && req.method === 'POST') {
      await entry.service.refresh()
      if (!authorize(peer, session)) return fail(403)
      return json(snapshot())
    }
    if (req.method !== 'GET') return fail(405)
    if (pathname === '/drawing/file') {
      try {
        const service = entry.service
        const result = await service.file(searchParams.get('id') ?? '')
        if (
          !result ||
          service !== entry.service ||
          authorize(peer, session) !== entry
        )
          return fail(403)
        const { file, data } = result
        const type = new Map([
          ['png', 'image/png'],
          ['jpg', 'image/jpeg'],
          ['jpeg', 'image/jpeg'],
          ['webp', 'image/webp'],
          ['json', 'text/plain'],
          ['yaml', 'text/plain'],
          ['txt', 'text/plain'],
          ['md', 'text/plain'],
        ]).get(file.format)
        res.setHeader('Content-Type', type ?? 'application/octet-stream')
        if (!type || searchParams.has('download'))
          res.setHeader(
            'Content-Disposition',
            "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
          )
        return res.end(data)
      } catch {
        return fail(409)
      }
    }
    if (pathname !== '/drawing/events') return fail(404)
    const key = JSON.stringify([peer.id, session])
    streams.get(key)?.replace()
    lifecycle?.reconnect(session)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    function close() {
      if (streams.get(key)?.close !== close) return
      streams.delete(key)
      if (workspace && ![...streams.values()].some((s) => s.entry === entry)) {
        // A reconnect replaces the stream without ending the turn.
        lifecycle?.disconnect(session)
      }
      peer.signal.removeEventListener('abort', close)
      res.end()
    }
    function send() {
      if (!authorize(peer, session)) return close()
      res.write('data: ' + JSON.stringify(snapshot()) + '\n\n')
    }
    streams.set(key, {
      entry,
      peer,
      close,
      send,
      replace() {
        res.write('event: replaced\ndata: {}\n\n')
        close()
      },
    })
    peer.signal.addEventListener('abort', close, { once: true })
    res.once('close', close)
    send()
  }
  // A persisted binding alone cannot authorize a model after restart.
  register?.((session) => {
    const entry = sessions.get(session)
    if (!entry) return
    for (const stream of streams.values()) {
      if (stream.entry === entry && authorize(stream.peer, session) === entry)
        return entry
    }
  })
  ctx.effect(() => {
    const remove = ctx.webServer.register({
      kind: 'prefix',
      path: '/drawing',
      auth: 'required',
      handler,
    })
    return () => {
      remove()
      for (const stream of streams.values()) stream.close()
    }
  }, 'review routes')
}

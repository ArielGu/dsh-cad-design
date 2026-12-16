import { digest, openReview } from '@dsh/server'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const codex = !!process.env.DSH_CODEX_HOME
export const inject = [
  'webServer',
  'sessions',
  ...(codex ? ['drawingAgents'] : []),
]

export async function apply(ctx) {
  const dir = process.env.DSH_REVIEW
  const origin = ctx.webServer.getOrigin()
  const entries = JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8'))
  const peers = new WeakMap()
  const sessions = new Map()
  const projects = new Map()
  const streams = new Map()
  function publish(entry) {
    for (const stream of streams.values())
      if (stream.entry === entry) stream.send()
  }
  function connect(entry) {
    if (codex && !entry.agent)
      entry.agent = ctx.drawingAgents.bind({
        project: entry.project,
        session: entry.session,
        service: entry.service,
        packHash: entry.pin.packHash,
        changed: () => publish(entry),
      })
  }
  function authorize(peer, session) {
    const entry = sessions.get(session)
    if (
      entry &&
      peers.get(peer) === entry &&
      !peer.signal.aborted &&
      ctx.sessions.get(session)
    )
      return entry
  }
  async function handler(req, res, peer) {
    res.setHeader('Cache-Control', 'no-store, no-transform')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const fail = (status) => {
      res.writeHead(status)
      res.end()
    }
    const json = (value) => {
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
    const { pathname, searchParams } = new URL(req.url, origin)
    const session = searchParams.get('session')
    if (!session || !ctx.sessions.get(session)) return fail(403)
    if (pathname === '/drawing/bind' && req.method === 'POST') {
      const entry = projects.get(digest(req.headers['x-review-key'] ?? ''))
      if (!entry || (peers.has(peer) && peers.get(peer) !== entry))
        return fail(403)
      if (!entry.session) {
        if (sessions.has(session)) return fail(409)
        writeFileSync(
          entry.binding,
          JSON.stringify({ session, project: entry.project, pin: entry.pin }),
          { flag: 'wx', mode: 0o600 },
        )
        entry.session = session
        sessions.set(session, entry)
      }
      connect(entry)
      peers.set(peer, entry)
      return json({ session: entry.session })
    }
    const entry = authorize(peer, session)
    if (!entry) return fail(403)
    const snapshot = () => ({
      session,
      ...entry.service.snapshot(),
      codex,
      review: entry.agent?.snapshot(),
    })
    if (
      entry.agent &&
      req.method === 'POST' &&
      pathname === '/drawing/review'
    ) {
      await entry.service.refresh()
      if (!authorize(peer, session)) return fail(403)
      if (
        !entry.agent.start(
          req.headers['x-request-id'],
          req.headers['x-input-version'],
        )
      )
        return fail(409)
      return json({ accepted: true })
    }
    if (
      entry.agent &&
      req.method === 'POST' &&
      pathname === '/drawing/cancel'
    ) {
      if (!entry.agent.cancel(req.headers['x-request-id'])) return fail(409)
      return json({ accepted: true })
    }
    if (pathname === '/drawing/refresh' && req.method === 'POST') {
      await entry.service.refresh()
      if (!authorize(peer, session)) return fail(403)
      return json(snapshot())
    }
    if (req.method !== 'GET') return fail(405)
    if (pathname === '/drawing/file') {
      try {
        const result = await entry.service.file(searchParams.get('id'))
        if (!result || !authorize(peer, session)) return fail(403)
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
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    function close() {
      if (streams.get(key)?.close !== close) return
      streams.delete(key)
      peer.signal.removeEventListener('abort', close)
      res.end()
    }
    function send() {
      if (!authorize(peer, session)) return close()
      res.write('data: ' + JSON.stringify(snapshot()) + '\n\n')
    }
    streams.set(key, {
      entry,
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
  for (const config of entries) {
    const binding = join(dir, config.project + '.json')
    const entry = { binding, project: config.project, pin: config.pin }
    if (existsSync(binding)) {
      const saved = JSON.parse(readFileSync(binding, 'utf8'))
      if (
        saved.project !== config.project ||
        JSON.stringify(saved.pin) !== JSON.stringify(config.pin) ||
        sessions.has(saved.session)
      )
        throw Error('Invalid review binding')
      entry.session = saved.session
      sessions.set(saved.session, entry)
    }
    entry.service = await openReview(config, () => {
      entry.agent?.validate()
      publish(entry)
    })
    ctx.effect(() => () => entry.service.close(), 'review watcher')
    if (entry.session) connect(entry)
    ctx.effect(() => () => entry.agent?.close(), 'review dispatch')
    projects.set(config.keyHash, entry)
  }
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

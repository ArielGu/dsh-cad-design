import {
  readFileSync,
  unlinkSync,
  watch,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

export const inject = ['webServer', 'sessions']

// Only the pilot runner provisions grants, outside the browser and work directory.
export function apply(ctx) {
  const root = process.env.DSH_PILOT_ROOT
  if (!root) throw Error('Missing pilot fixtures')
  const file = (name) => join(root, name)
  const read = (name) => JSON.parse(readFileSync(file(name), 'utf8'))
  const streams = new Map()
  const origin = ctx.webServer.getOrigin()
  function snapshot(session, sample) {
    return {
      session,
      sample,
      revision: read(sample + '.json'),
      ...read('picture.json'),
    }
  }
  function allowed(peer, session) {
    const grant = read('grants.json').find(
      (g) => g.peer === peer.id && g.session === session,
    )
    if (
      grant &&
      ctx.sessions.get(session) &&
      ['A', 'B', 'C'].includes(grant.sample)
    )
      return grant.sample
  }
  function handler(req, res, peer) {
    res.setHeader('Cache-Control', 'no-store')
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
      (req.headers.origin && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] !== 'same-origin'
    )
      return fail(403)
    const { pathname, searchParams } = new URL(req.url, origin)
    const session = searchParams.get('session')
    if (pathname === '/drawing/identity' && req.method === 'GET')
      return json({ peer: peer.id, live: !!ctx.sessions.get(session) })
    const sample = allowed(peer, session)
    if (!sample) return fail(403)
    if (
      pathname === '/drawing/refresh' &&
      req.method === 'POST' &&
      req.headers.origin === origin
    )
      return json(snapshot(session, sample))
    if (req.method !== 'GET') return fail(405)
    if (pathname === '/drawing/file') {
      if (searchParams.get('id') !== sample + '-picture') return fail(403)
      const bytes = readFileSync(file(sample + '.png'))
      if (
        createHash('sha256').update(bytes).digest('hex') !==
        read('picture.json').sha256
      )
        return fail(409)
      res.setHeader('Content-Type', 'image/png')
      return res.end(bytes)
    }
    if (pathname !== '/drawing/events') return fail(404)
    const key = JSON.stringify([peer.id, session])
    streams.get(key)?.replace()
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
    })
    let last
    function close() {
      if (streams.get(key)?.close !== close) return
      streams.delete(key)
      peer.signal.removeEventListener('abort', close)
      res.end()
    }
    function send() {
      try {
        if (allowed(peer, session) !== sample) return close()
        const data = JSON.stringify(snapshot(session, sample))
        if (data !== last) res.write('data: ' + data + '\n\n')
        last = data
      } catch {
        close()
      }
    }
    streams.set(key, {
      session,
      close,
      send,
      replace() {
        res.write('event: replaced\ndata: {}\n\n')
        close()
      },
    })
    res.once('close', close)
    peer.signal.addEventListener('abort', close, { once: true })
    send()
  }
  const release = ctx.effect(function* () {
    yield ctx.webServer.register({
      kind: 'prefix',
      path: '/drawing',
      auth: 'required',
      handler,
    })
    const watcher = watch(root, () => {
      if (existsSync(file('stop'))) {
        const active = streams.size
        watcher.once('close', () =>
          writeFileSync(
            join(root, '../released.json'),
            JSON.stringify({ active, streams: streams.size }),
          ),
        )
        release()
        return
      }
      if (existsSync(file('disconnect.json'))) {
        const session = read('disconnect.json')
        unlinkSync(file('disconnect.json'))
        for (const stream of streams.values())
          if (stream.session === session) stream.close()
      }
      for (const stream of streams.values()) stream.send()
    })
    yield () => {
      watcher.close()
      for (const stream of streams.values()) stream.close()
    }
  }, 'drawing pilot routes and subscriptions')
}

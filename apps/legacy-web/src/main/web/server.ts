import { createServer, type RequestListener } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { action, type Project } from '@dsh/shared/contracts/client'
import type { Workspace } from '../sessions/workspace.ts'

export function webServer(
  port: number,
  projects: Project[],
  workspace: (p: Project) => Pick<Workspace, 'execute' | 'subscribe' | 'file'>,
  dev?: RequestListener,
) {
  const cookie = 'dsh' + port + '=' + randomBytes(32).toString('hex')
  return createServer(async (req, res) => {
    const host = '127.0.0.1:' + (port || req.socket.localPort),
      origin = 'http://' + host
    const path = req.url?.split('?')[0] ?? ''
    const end = (code: number, obj: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(obj))
    }
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== origin)
    )
      return end(403, '无效来源')
    try {
      if (path.startsWith('/api/')) {
        if (!req.headers.cookie?.split('; ').includes(cookie))
          return end(403, '请刷新页面重新连接')
        if (path === '/api/projects' && req.method === 'GET')
          return end(200, projects)
        const [, prefix, id, resource] = path.split('/')
        const project = projects.find((p) => p.id === id)
        if (prefix !== 'api' || !project) return end(404, '未知项目')
        if (resource === 'files' && req.method === 'GET') {
          const fileId = path.split('/')[4]
          if (!/^[a-f0-9]{64}$/.test(fileId)) return end(404, '无效文件')
          const { file, data } = await workspace(project).file(fileId)
          const mime: Record<string, string> = {
            png: 'image/png',
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            webp: 'image/webp',
            pdf: 'application/pdf',
            json: 'text/plain; charset=utf-8',
            yaml: 'text/plain; charset=utf-8',
            yml: 'text/plain; charset=utf-8',
            txt: 'text/plain; charset=utf-8',
            md: 'text/plain; charset=utf-8',
          }
          const download =
            !mime[file.format] || req.url?.endsWith('?download=1')
          res.setHeader(
            'Content-Type',
            mime[file.format] ?? 'application/octet-stream',
          )
          res.setHeader(
            'Content-Disposition',
            (download ? 'attachment' : 'inline') +
              "; filename*=UTF-8''" +
              encodeURIComponent(file.name),
          )
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; frame-ancestors 'self'",
          )
          res.setHeader('X-Frame-Options', 'SAMEORIGIN')
          res.end(data)
          return
        }
        if (resource === 'events' && req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            Connection: 'keep-alive',
          })
          const off = workspace(project).subscribe((s) => {
            if (res.writableLength > 4_000_000) return res.destroy()
            res.write(
              'id: ' + s.revision + '\ndata: ' + JSON.stringify(s) + '\n\n',
            )
          })
          const timer = setInterval(() => res.write(': ping\n\n'), 15000)
          res.on('close', () => {
            clearInterval(timer)
            off()
          })
          return
        }
        if (
          resource === 'action' &&
          req.method === 'POST' &&
          req.headers.origin === origin &&
          req.headers['content-type'] === 'application/json'
        ) {
          let raw = ''
          req.setEncoding('utf8')
          for await (const chunk of req) {
            raw += chunk
            if (raw.length > 250000) return end(413, '请求过大')
          }
          const parsed = action.safeParse(JSON.parse(raw))
          if (!parsed.success) return end(400, '参数无效')
          return end(200, await workspace(project).execute(parsed.data))
        }
        return end(405, '不支持的操作')
      }
      if (path === '/' || path === '/index.html')
        res.setHeader(
          'Set-Cookie',
          cookie + '; Path=/api; HttpOnly; SameSite=Strict',
        )
      if (dev) return dev(req, res)
      const file = path === '/' ? '/index.html' : path
      if (
        !/^\/(?:index\.html|assets\/[a-zA-Z0-9_-]+\.(?:css|js|svg))$/.test(file)
      )
        return end(404, 'Not found')
      const mime: Record<string, string> = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.svg': 'image/svg+xml',
      }
      res.setHeader('Content-Type', mime[extname(file)])
      res.end(await readFile('dist/legacy-web' + file))
    } catch (e) {
      if (!res.headersSent)
        end(400, e instanceof Error ? e.message : '请求失败')
    }
  })
}

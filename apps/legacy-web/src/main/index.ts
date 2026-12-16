import { configuredHarness } from './runtime/sdk.ts'
import { projects, lockEntry } from '@dsh/server'
import { Workspace } from './sessions/workspace.ts'
import { webServer } from './web/server.ts'

const release = lockEntry('legacy')
const port = Number(process.env.DSH_PORT || 4317)
const roots = projects()
const active = new Map<string, Workspace>()
const dev = process.argv.includes('--dev')
  ? await (
      await import('vite')
    ).createServer({
      configFile: 'apps/legacy-web/vite.config.ts',
      server: { middlewareMode: true, hmr: false, cors: false },
    })
  : undefined
const server = webServer(
  port,
  roots,
  (p) => {
    let ws = active.get(p.id)
    if (!ws) {
      ws = new Workspace(p.path, {}, configuredHarness(p))
      active.set(p.id, ws)
      void ws.start()
    }
    return ws
  },
  dev?.middlewares,
)
server.listen(port, '127.0.0.1', () =>
  console.log('DSH  http://127.0.0.1:' + port),
)
async function shutdown() {
  server.close()
  server.closeAllConnections()
  await Promise.allSettled([...active.values()].map((w) => w.stop()))
  await dev?.close()
  release()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)

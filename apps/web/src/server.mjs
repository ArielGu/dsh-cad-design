import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'

export async function startPilot(
  tmp,
  { review = false, codex = false, bundle, modelEnv } = {},
) {
  const home = join(tmp, bundle === undefined ? 'home' : 'bundle-home'),
    work = join(tmp, 'work'),
    root = join(tmp, 'fixtures')
  const patch = fileURLToPath(
    new URL(
      codex
        ? '../../../configs/patches/web-review.yml'
        : '../../../configs/patches/web-pilot.yml',
      import.meta.url,
    ),
  )
  if (bundle === undefined) {
    const { bootstrap } = await import('./bootstrap.mjs')
    await bootstrap(home, review, codex)
  } else {
    if (!review || (codex && !bundle))
      throw Error('Drawing bundle requires read-only review')
    const { configureDrawingProfile } =
      await import('../../../tools/harness/drawing-profile.mjs')
    await configureDrawingProfile(home, bundle)
  }
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL(
          '../../../tools/harness/node_modules/@deepseek-ai/dsh/lib/bin.js',
          import.meta.url,
        ),
      ),
      '--profile',
      'web',
      ...(bundle === undefined ? ['--patch', patch] : []),
      '--no-open',
      '--port',
      '0',
    ],
    {
      cwd: work,
      env: {
        PATH: process.env.PATH,
        HOME: tmp,
        DSH_HOME: home,
        ...modelEnv,
        ...(codex
          ? {
              DSH_CODEX_HOME:
                process.env.CODEX_HOME || join(homedir(), '.codex'),
            }
          : {}),
        ...(review
          ? { DSH_REVIEW: join(tmp, 'review') }
          : { DSH_PILOT_ROOT: root }),
        LANG: 'zh_CN.UTF-8',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(Error('Web startup timeout')),
      60000,
    )
    child.once('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
    child.on('exit', () => {
      clearTimeout(timeout)
      reject(Error('Web exited'))
    })
    let data = ''
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (b) => {
        if (data === null) return
        data += b
        const m = data.match(/http:\/\/127.0.0.1:\d+\/\?token=[\w-]+\s/)
        if (m) {
          clearTimeout(timeout)
          data = null
          resolve(m[0].trim())
        }
      })
  })
  return {
    ready,
    exited: new Promise((resolve) => child.once('close', resolve)),
    async stop() {
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        child.kill('SIGTERM')
        const timer = setTimeout(() => child.kill('SIGKILL'), 4000)
        await once(child, 'exit').catch(() => {})
        clearTimeout(timer)
      }
    },
  }
}

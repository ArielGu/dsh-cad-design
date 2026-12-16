import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { bootstrap } from './bootstrap.mjs'

export async function startPilot(tmp, { review = false, codex = false } = {}) {
  const home = join(tmp, 'home'),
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
  await bootstrap(home, review, codex)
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
      '--patch',
      patch,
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

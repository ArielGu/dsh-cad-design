import { join } from 'node:path'
import { z } from 'zod'
import { spawn } from 'node:child_process'

export interface ProcessOptions {
  signal?: AbortSignal
  timeout?: number
  projectEnvironment?: string
}
export interface ProcessResult {
  code: number | null
  stdout: string
  stderr: string
}

// Kill the whole CLI tree (uv, Python, and any CAD subprocesses). Always wait
// for close before releasing a run. Never pass model/provider credentials.
export function uv(
  root: string,
  args: string[],
  { signal, timeout = 30000, projectEnvironment }: ProcessOptions = {},
) {
  signal?.throwIfAborted()
  return new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn('uv', args, {
      cwd: root,
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'en_US.UTF-8',
        PYTHONDONTWRITEBYTECODE: '1',
        UV_OFFLINE: '1',
        ...(projectEnvironment
          ? { UV_PROJECT_ENVIRONMENT: projectEnvironment }
          : {}),
      },
    })
    let error: Error | undefined,
      killTimer: NodeJS.Timeout | undefined,
      bytes = 0
    const stdout: Buffer[] = []
    const kill = (sig: NodeJS.Signals) => {
      if (child.pid)
        try {
          process.kill(-child.pid, sig)
        } catch (e) {
          if (e instanceof Error && (!('code' in e) || e.code !== 'ESRCH'))
            error = e
        }
    }
    function stop(reason: string) {
      if (error) return
      error = Error(reason)
      kill('SIGTERM')
      killTimer = setTimeout(() => kill('SIGKILL'), 1500)
    }
    const abort = () => stop('cancelled')
    const timer = setTimeout(() => stop('timeout'), timeout)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdout.on('data', (b) => {
      if ((bytes += b.length) > 8 * 1024 * 1024) stop('output_limit')
      else stdout.push(b)
    })
    const stderr: Buffer[] = []
    child.stderr.on('data', (b) => {
      if ((bytes += b.length) > 8 * 1024 * 1024) stop('output_limit')
      else stderr.push(b)
    })
    child.once('error', () => {
      error = Error('uv unavailable')
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      signal?.removeEventListener('abort', abort)
      if (error) {
        kill('SIGKILL')
        reject(error)
      } else
        resolve({
          code,
          stderr: Buffer.concat(stderr).toString('utf8').slice(-1200),
          stdout: Buffer.concat(stdout).toString('utf8').trim(),
        })
    })
  })
}

export async function python(
  root: string,
  script: string,
  args: string[],
  options: ProcessOptions = {},
) {
  const result = await uv(
    root,
    ['run', '--no-sync', 'python', script, ...args],
    options,
  )
  let data: unknown
  try {
    data = JSON.parse(result.stdout)
  } catch {
    throw Error('Python did not return a terminal JSON result')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw Error('Invalid CLI response')
  return {
    code: result.code,
    data: z.record(z.string(), z.unknown()).parse(data),
  }
}

// Source modules live one level below the Python files. Published chunks and
// their Python resources share the archive root.
export function pythonEntry(name: 'front.py' | 'production.py') {
  return join(
    import.meta.dirname,
    import.meta.url.endsWith('.ts') ? '..' : '.',
    name,
  )
}

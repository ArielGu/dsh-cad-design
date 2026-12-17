import type { DynamicToolFunctionSpec } from '@dsh/codex-adapter/protocol/v2/DynamicToolFunctionSpec'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { createInterface } from 'node:readline'
import type { ClientRequest } from '@dsh/codex-adapter/protocol/ClientRequest'
import type { ServerRequest } from '@dsh/codex-adapter/protocol/ServerRequest'
import type { ServerNotification } from '@dsh/codex-adapter/protocol/ServerNotification'
import type { ThreadStartResponse } from '@dsh/codex-adapter/protocol/v2/ThreadStartResponse'
import type { ThreadResumeResponse } from '@dsh/codex-adapter/protocol/v2/ThreadResumeResponse'
import type { TurnStartResponse } from '@dsh/codex-adapter/protocol/v2/TurnStartResponse'
import type { GetAccountResponse } from '@dsh/codex-adapter/protocol/v2/GetAccountResponse'
import type { GetAccountRateLimitsResponse } from '@dsh/codex-adapter/protocol/v2/GetAccountRateLimitsResponse'
import type { ModelListResponse } from '@dsh/codex-adapter/protocol/v2/ModelListResponse'

type Params<M> = Extract<ClientRequest, { method: M }>['params']
type Responses = {
  'account/login/start': import('@dsh/codex-adapter/protocol/v2/LoginAccountResponse').LoginAccountResponse
  'thread/list': import('@dsh/codex-adapter/protocol/v2/ThreadListResponse').ThreadListResponse
  'thread/name/set': unknown
  initialize: unknown
  'account/read': GetAccountResponse
  'account/rateLimits/read': GetAccountRateLimitsResponse
  'model/list': ModelListResponse
  'thread/read': import('@dsh/codex-adapter/protocol/v2/ThreadReadResponse').ThreadReadResponse
  'thread/start': ThreadStartResponse
  'thread/resume': ThreadResumeResponse
  'turn/start': TurnStartResponse
  'turn/interrupt': unknown
}
// The npm Codex launcher can own a native App Server child.
function terminate(
  child: ChildProcessWithoutNullStreams,
  signal: NodeJS.Signals,
) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    child.kill(signal)
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ESRCH') return
    if (child.exitCode === null && !child.signalCode) child.kill(signal)
  }
}
type Options = {
  signal?: AbortSignal
  cwd: string
  command?: string
  args?: string[]
  timeoutMs?: number
  experimentalTools?: boolean
  flushReviewOnAbort?: boolean
  codexHome?: string
  onRequest?: (request: ServerRequest) => Promise<unknown>
}

export class CodexAdapter extends EventEmitter<{
  notification: [ServerNotification]
  disconnected: [Error]
}> {
  private options: Options
  private child?: ChildProcessWithoutNullStreams
  private nextId = 0
  private pending = new Map<
    number,
    (error: Error | null, value?: unknown) => void
  >()

  constructor(options: Options) {
    super()
    this.options = options
  }

  async start() {
    if (this.child) throw new Error('Already started')
    this.options.signal?.throwIfAborted()
    const { command = 'codex', args = ['app-server'], cwd } = this.options
    const child = (this.child = spawn(command, args, {
      cwd,
      stdio: 'pipe',
      detached: process.platform !== 'win32',
      ...(this.options.codexHome
        ? {
            env: {
              PATH: process.env.PATH,
              HOME: process.env.HOME,
              LANG: process.env.LANG,
              CODEX_HOME: this.options.codexHome,
            },
          }
        : {}),
    }))
    const abort = () => {
      const kill = () => {
        if (this.child === child) terminate(child, 'SIGKILL')
      }
      // A read-only review sends turn/interrupt and may also owe a refusal
      // to the server. Give stdin a bounded flush before killing a stuck peer.
      if (this.options.flushReviewOnAbort) setTimeout(kill, 150).unref()
      else queueMicrotask(kill)
    }
    this.options.signal?.addEventListener('abort', abort, { once: true })
    const fail = (error: Error) => {
      this.options.signal?.removeEventListener('abort', abort)
      if (this.child !== child) return
      this.child = undefined
      for (const finish of this.pending.values()) finish(error)
      if (child.exitCode === null && !child.signalCode)
        terminate(child, 'SIGKILL')
      this.emit('disconnected', error)
    }
    child.stderr.resume() // Avoid forwarding potentially sensitive diagnostics.
    child.on('error', fail)
    child.stdin.on('error', fail)
    child.once('exit', (code, signal) =>
      fail(new Error('Codex exited: ' + (signal ?? code))),
    )
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (this.child !== child) return
      let message
      try {
        message = JSON.parse(line)
      } catch {
        return fail(new Error('Invalid JSON from Codex'))
      }
      if (!message || typeof message !== 'object')
        return fail(new Error('Invalid RPC frame'))
      if (!message.method) {
        const error = message.error ? new Error(message.error.message) : null
        this.pending.get(message.id)?.(error, message.result)
      } else if (message.id != null) {
        void this.answer(child, message)
      } else {
        this.emit('notification', message)
      }
    })
    try {
      await this.request('initialize', {
        clientInfo: { name: 'dsh_ai_design', title: 'DSH', version: '0.1.0' },
        capabilities: this.options.experimentalTools
          ? { experimentalApi: true, requestAttestation: false }
          : null,
      })
      this.write({ method: 'initialized', params: {} })
    } catch (error) {
      await this.stop()
      throw error
    }
  }

  private write(frame: unknown) {
    if (!this.child?.stdin.writable) throw new Error('Codex disconnected')
    this.child.stdin.write(JSON.stringify(frame) + '\n')
  }

  private async answer(
    child: ChildProcessWithoutNullStreams,
    request: ServerRequest,
  ) {
    const id = request.id
    try {
      if (!this.options.onRequest) throw new Error('Unhandled request')
      const result = await this.options.onRequest(request)
      if (result === undefined) throw new Error('Missing response')
      if (this.child === child) this.write({ id, result })
    } catch {
      if (this.child === child && child.stdin.writable)
        this.write({
          id,
          error: { code: -32603, message: 'Client cannot handle this request' },
        })
    }
  }

  request<M extends keyof Responses>(
    method: M,
    params: Params<M> &
      (M extends 'thread/start'
        ? { dynamicTools?: DynamicToolFunctionSpec[] }
        : unknown),
  ): Promise<Responses[M]> {
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => finish(new Error(method + ' timed out')),
        this.options.timeoutMs ?? 30000,
      )
      const finish = (error: Error | null, result?: unknown) => {
        clearTimeout(timer)
        this.pending.delete(id)
        if (error) reject(error)
        else resolve(result as Responses[M])
      }
      this.pending.set(id, finish)
      try {
        this.write({ id, method, params })
      } catch (e) {
        finish(e as Error)
      }
    })
  }

  async selectModel(preferred?: string) {
    const { data } = await this.request('model/list', {})
    const model = preferred || (data.find((m) => m.isDefault) ?? data[0])?.model
    if (!model) throw new Error('No available Codex model')
    return model
  }

  async stop() {
    const child = this.child
    if (!child) return
    const exit = once(child, 'exit')
    child.stdin.end()
    const timer = setTimeout(() => terminate(child, 'SIGKILL'), 1500)
    try {
      await exit
    } finally {
      clearTimeout(timer)
    }
  }
}

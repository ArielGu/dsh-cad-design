import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { createInterface } from 'node:readline'
import type { ClientRequest } from './protocol/ClientRequest'
import type { ServerRequest } from './protocol/ServerRequest'
import type { ServerNotification } from './protocol/ServerNotification'
import type { ThreadStartResponse } from './protocol/v2/ThreadStartResponse'
import type { ThreadResumeResponse } from './protocol/v2/ThreadResumeResponse'
import type { TurnStartResponse } from './protocol/v2/TurnStartResponse'
import type { GetAccountResponse } from './protocol/v2/GetAccountResponse'
import type { GetAccountRateLimitsResponse } from './protocol/v2/GetAccountRateLimitsResponse'
import type { ModelListResponse } from './protocol/v2/ModelListResponse'

type Params<M> = Extract<ClientRequest, { method: M }>['params']
type Responses = {
  'account/login/start': import('./protocol/v2/LoginAccountResponse').LoginAccountResponse
  'thread/list': import('./protocol/v2/ThreadListResponse').ThreadListResponse
  'thread/name/set': unknown
  initialize: unknown
  'account/read': GetAccountResponse
  'account/rateLimits/read': GetAccountRateLimitsResponse
  'model/list': ModelListResponse
  'thread/read': import('./protocol/v2/ThreadReadResponse').ThreadReadResponse
  'thread/start': ThreadStartResponse
  'thread/resume': ThreadResumeResponse
  'turn/start': TurnStartResponse
  'turn/interrupt': unknown
}
type Options = {
  cwd: string
  command?: string
  args?: string[]
  timeoutMs?: number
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
    const { command = 'codex', args = ['app-server'], cwd } = this.options
    const child = (this.child = spawn(command, args, {
      cwd,
      stdio: 'pipe',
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
    const fail = (error: Error) => {
      if (this.child !== child) return
      this.child = undefined
      for (const finish of this.pending.values()) finish(error)
      if (child.exitCode === null && !child.signalCode) child.kill()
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
        capabilities: null,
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
    params: Params<M>,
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
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    try {
      await exit
    } finally {
      clearTimeout(timer)
    }
  }
}

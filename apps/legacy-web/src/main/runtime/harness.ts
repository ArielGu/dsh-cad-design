import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { dirname } from 'node:path'
import type { Chat, Question, Snapshot } from '@dsh/shared/types/workspace'
import type { Runtime, RuntimeAction, Result } from './types.ts'
import { upsert } from '../sessions/items.ts'

export type Answer = Record<string, string> | null
export type AnalysisRequest = {
  sessionId: string
  resume: boolean
  text: string
  signal: AbortSignal
  progress: (text: string) => void
  ask: (questions: Question[], signal: AbortSignal) => Promise<Answer>
}
export type HarnessOptions = {
  model: string
  provider: string
  history: string
  probe: (signal?: AbortSignal) => Promise<void>
  run: (request: AnalysisRequest) => Promise<string>
}

export class HarnessRuntime implements Runtime {
  readonly engine = 'harness'
  readonly state: Snapshot = {
    revision: 0,
    status: 'starting',
    models: [],
    more: false,
    chats: [],
    pending: [],
  }
  private config: HarnessOptions
  private changed: () => void
  private active = new Map<
    string,
    { controller: AbortController; done: Promise<void> }
  >()
  private replies = new Map<string, (answer: Answer) => void>()
  private closed = false
  private probe = new AbortController()
  constructor(config: HarnessOptions, changed: () => void) {
    this.config = config
    this.changed = changed
  }
  async start() {
    const { model, provider, history } = this.config
    try {
      if (existsSync(history)) {
        const chats: Chat[] = JSON.parse(readFileSync(history, 'utf8'))
        if (
          !Array.isArray(chats) ||
          chats.some(
            (c) =>
              c.engine !== 'harness' || !/^harness:[a-zA-Z0-9_-]+$/.test(c.id),
          )
        )
          throw Error('分析历史无效')
        this.state.chats = chats.map((c) => ({ ...c, turn: undefined }))
      }
      await this.config.probe(this.probe.signal)
      if (this.closed) return
      this.state.status = 'ready'
      this.state.analysis = { model, provider, available: true }
    } catch {
      this.state.status = 'error'
      this.state.analysis = {
        model,
        provider,
        available: false,
        error: '分析引擎不可用，请检查 SDK、模型配置及隔离环境',
      }
    }
    this.changed()
  }
  private save() {
    const file = this.config.history
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const tmp = file + '.' + randomUUID()
    writeFileSync(tmp, JSON.stringify(this.state.chats), {
      mode: 0o600,
      flag: 'wx',
    })
    renameSync(tmp, file)
  }
  private clear(thread: string) {
    for (const p of this.state.pending.filter((p) => p.thread === thread))
      this.replies.get(p.id)?.(null)
  }
  async stop() {
    this.closed = true
    this.probe.abort()
    for (const { controller } of this.active.values()) controller.abort()
    await Promise.allSettled([...this.active.values()].map((a) => a.done))
  }
  async execute(a: RuntimeAction): Promise<Result> {
    if (this.closed) throw Error('分析引擎已关闭')
    if (a.type === 'reply') {
      const reply = this.replies.get(a.id)
      if (!reply) throw Error('请求已处理')
      reply(a.allow ? (a.answers ?? {}) : null)
      return {}
    }
    if (a.type !== 'send' && !('id' in a)) throw Error('不支持此操作')
    let chat = this.state.chats.find((c) => c.id === a.id)
    if (a.id && !chat) throw Error('分析会话不存在')
    if (a.type === 'open' && chat) return { id: chat.id }
    if (this.state.status !== 'ready') throw Error('分析引擎未就绪')
    if (a.type === 'rename' && chat) {
      chat.title = a.title
      this.save()
      this.changed()
      return {}
    }
    if (a.type === 'stop' && chat) {
      if (chat.turn !== a.turn) throw Error('该轮已结束')
      const work = this.active.get(chat.id)
      work?.controller.abort()
      await work?.done
      return {}
    }
    if (a.type !== 'send' || a.run) throw Error('分析会话仅支持只读分析')
    if (a.model !== this.config.model || a.effort !== 'default')
      throw Error('分析模型已变化')
    if (chat?.sourceRun && a.material && chat.sourceRun.key !== a.material.key)
      throw Error('分析其他运行请新建会话')
    if (chat?.turn) throw Error('分析尚未结束')
    if (
      chat &&
      (chat.model !== a.model ||
        (chat.provider && chat.provider !== this.config.provider))
    )
      throw Error('请用当前模型新建分析会话')
    if (!chat) {
      chat = {
        provider: this.config.provider,
        id: 'harness:session-' + randomUUID().replaceAll('-', ''),
        engine: 'harness',
        model: a.model,
        title: a.text.slice(0, 48),
        messages: [],
        updated: 0,
      }
      this.state.chats.unshift(chat)
    }
    const turn = randomUUID(),
      controller = new AbortController()
    chat.sourceRun = a.material ?? chat.sourceRun
    chat.turn = turn
    chat.updated = Date.now() / 1000
    upsert(chat, {
      id: turn + '-prompt',
      kind: 'user',
      text: a.context ?? a.text,
    })
    const done = Promise.resolve().then(() =>
      this.drive(chat, turn, controller.signal, a.context ?? a.text, !!a.id),
    )
    this.active.set(chat.id, { controller, done })
    this.changed()
    return { id: chat.id }
  }
  private async drive(
    chat: Chat,
    turn: string,
    signal: AbortSignal,
    text: string,
    resume: boolean,
  ) {
    const live = () => !signal.aborted && chat.turn === turn
    const message = (kind: 'assistant' | 'error' | 'tool', text: string) => {
      upsert(chat, { id: turn, kind, text })
      this.changed()
    }
    try {
      if (signal.aborted) return
      this.save()
      const result = await this.config.run({
        sessionId: chat.id.slice('harness:'.length),
        resume,
        text,
        signal,
        progress: (value) => {
          if (live()) message('tool', value)
        },
        ask: (questions, cancel) =>
          new Promise((resolve) => {
            if (!live() || cancel.aborted) return resolve(null)
            const id = 'harness:' + randomUUID()
            const abort = () => finish(null)
            const finish = (answer: Answer) => {
              signal.removeEventListener('abort', abort)
              cancel.removeEventListener('abort', abort)
              this.replies.delete(id)
              this.state.pending = this.state.pending.filter((p) => p.id !== id)
              resolve(live() ? answer : null)
              this.changed()
            }
            signal.addEventListener('abort', abort)
            cancel.addEventListener('abort', abort)
            this.replies.set(id, finish)
            this.state.pending.push({
              id,
              turn,
              thread: chat.id,
              questions,
              title: '分析需要补充信息',
              details: '',
            })
            this.changed()
          }),
      })
      if (live()) message('assistant', result)
    } catch {
      if (live())
        message(
          'error',
          '分析执行失败，请检查独立模型配置和连接。未转交 Codex。',
        )
    } finally {
      if (signal.aborted) message('error', '已停止分析')
      this.clear(chat.id)
      chat.turn = undefined
      this.active.delete(chat.id)
      try {
        this.save()
      } catch {
        message('error', '分析历史保存失败')
      }
      this.changed()
    }
  }
}

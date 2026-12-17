import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import type { Thread } from '@dsh/codex-adapter/protocol/v2/Thread'
import type { ServerNotification } from '@dsh/codex-adapter/protocol/ServerNotification'
import type { ServerRequest } from '@dsh/codex-adapter/protocol/ServerRequest'
import type { Runtime, RuntimeAction } from './types.ts'
import type { Chat, Snapshot, Pending } from '@dsh/shared/types/workspace'
import { addItem, upsert } from '../sessions/items.ts'
import { ThreadIndex } from '../sessions/thread-index.ts'
import { randomUUID } from 'node:crypto'

import { existsSync } from 'node:fs'

export function legacyCommand() {
  const desktop =
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
  return (
    process.env.DSH_LEGACY_CODEX ||
    (process.platform === 'darwin' && existsSync(desktop) ? desktop : 'codex')
  )
}

export class CodexRuntime implements Runtime {
  readonly engine = 'codex' as const
  private changed: () => void
  readonly cwd: string
  readonly state: Snapshot = {
    revision: 0,
    status: 'starting',
    models: [],
    chats: [],
    pending: [],
    more: false,
  }
  private adapter: CodexAdapter
  private index: ThreadIndex
  private cursor?: string | null
  private loading = false
  private runtime: { command?: string; args?: string[] }
  private writers = new Map<string, CodexAdapter>()
  private launching = new Set<CodexAdapter>()
  private stopping = false
  private releasing = new Map<string, Promise<void>>()
  private starting = new Map<string, string | undefined>()
  private busy = new Set<string>()
  private replies = new Map<
    string,
    { resolve: (v: unknown) => void; request: ServerRequest }
  >()
  constructor(
    cwd: string,
    changed: () => void,
    runtime: { command?: string; args?: string[]; indexDir?: string } = {},
  ) {
    this.cwd = cwd
    this.index = new ThreadIndex(cwd, runtime.indexDir)
    this.runtime = {
      command: runtime.command ?? legacyCommand(),
      args: runtime.args,
    }
    this.changed = changed
    this.adapter = new CodexAdapter({
      ...this.runtime,
      cwd,
      timeoutMs: 60000,
    })
    this.adapter.on('notification', (n) => this.event(n))
    this.adapter.on('disconnected', (e) => {
      if (!this.stopping) this.failed(e)
    })
  }
  private failed(e: unknown) {
    this.state.status = 'error'
    this.state.error = String(e)
    this.changed()
  }
  async start() {
    if (this.loading || this.state.status === 'ready') return
    this.loading = true
    try {
      await this.adapter.stop()
      this.state.status = 'starting'
      this.state.error = undefined
      this.changed()
      await this.adapter.start()
      await this.refresh()
    } catch (e) {
      this.failed(e)
    } finally {
      this.loading = false
    }
  }
  async stop() {
    this.stopping = true
    await Promise.all([
      this.adapter.stop(),
      ...this.releasing.values(),
      ...Array.from(this.launching, (w) => w.stop()),
      ...Array.from(this.writers.values(), (w) => w.stop()),
    ])
  }
  private async refresh() {
    const { account } = await this.adapter.request('account/read', {
      refreshToken: false,
    })
    if (account?.type !== 'chatgpt') {
      this.replies.clear()
      this.state.pending = []
      this.state.account = undefined
      this.state.status = 'login'
      this.state.chats = []
      await Promise.all(Array.from(this.writers.values(), (w) => w.stop()))
      this.changed()
      return
    }
    const identity = {
      email: account.email ?? 'ChatGPT',
      plan: String(account.planType),
    }
    this.state.account = identity
    const { data } = await this.adapter.request('model/list', {})
    this.state.models = data
      .filter((m) => !m.hidden)
      .map((m) => ({
        id: m.model,
        efforts: m.supportedReasoningEfforts.map((e) => e.reasoningEffort),
        defaultEffort: m.defaultReasoningEffort,
      }))
    if (!this.state.models.length) throw Error('当前账号无可用模型')
    this.state.chats = this.state.chats.filter((c) => this.writers.has(c.id))
    this.cursor = null
    await this.history()
    this.state.status = 'ready'
    this.changed()
    this.adapter
      .request('account/rateLimits/read', undefined)
      .then(({ rateLimits }) => {
        if (rateLimits.primary && this.state.account === identity) {
          this.state.account.remaining = 100 - rateLimits.primary.usedPercent
          this.changed()
        }
      })
      .catch(() => {})
  }
  private async history() {
    const remaining = this.index.ids()
    for (const c of this.state.chats) remaining.delete(c.id)
    const seen = new Set<string | null | undefined>()
    const initial = this.state.chats.length
    // A page may contain only Desktop threads. Keep looking for DSH history.
    while (remaining.size && !seen.has(this.cursor)) {
      seen.add(this.cursor)
      const page = await this.adapter.request('thread/list', {
        cwd: this.cwd,
        limit: 40,
        sortKey: 'updated_at',
        cursor: this.cursor,
        archived: false,
      })
      for (const t of page.data) {
        if (
          !remaining.has(t.id) ||
          t.cwd !== this.cwd ||
          this.find(t.id) ||
          (!t.name && !t.preview)
        )
          continue
        remaining.delete(t.id)
        this.state.chats.push({
          id: t.id,
          engine: 'codex',
          title:
            t.name ||
            (t.preview.startsWith('[DSH 绘图上下文]')
              ? t.preview.split('\n\n').slice(1).join('\n\n') || t.preview
              : t.preview
            ).slice(0, 90),
          updated: t.updatedAt,
        })
      }
      this.cursor = page.nextCursor

      if (!this.cursor || this.state.chats.length > initial) break
    }
    this.state.more =
      !!this.cursor && remaining.size > 0 && !seen.has(this.cursor)
    this.changed()
  }
  private find(id: string) {
    return this.state.chats.find((c) => c.id === id)
  }
  private loadMessages(chat: Chat, thread: Thread) {
    chat.messages = []
    if (thread.name) chat.title = thread.name
    chat.updated = thread.updatedAt
    for (const t of thread.turns) {
      for (const i of t.items) addItem(chat, i)
      if (t.error || t.status === 'interrupted')
        upsert(chat, {
          id: t.id,
          kind: 'error',
          text: t.error?.message ?? '已停止本轮执行',
        })
    }
    this.changed()
  }
  private async open(id: string, writer?: CodexAdapter) {
    const chat = this.find(id)
    if (!chat) throw Error('找不到该项目的会话')
    await this.releasing.get(id)
    if (chat.turn || this.starting.has(id)) {
      if (writer) throw Error('请等待当前回复结束')
      return chat
    }
    const { thread } = await this.adapter.request('thread/read', {
      threadId: id,
      includeTurns: !writer,
    })
    if (thread.id !== id || thread.cwd !== this.cwd)
      throw Error('会话目录不匹配')
    if (!writer) {
      this.loadMessages(chat, thread)
      return chat
    }
    const r = await writer.request('thread/resume', {
      threadId: id,
      cwd: this.cwd,
      approvalPolicy: 'on-request',
    })
    if (r.thread.id !== id || r.thread.cwd !== this.cwd) {
      throw Error('恢复的会话或目录不匹配')
    }
    chat.model = r.model
    chat.effort = r.reasoningEffort ?? undefined
    this.loadMessages(chat, r.thread)
    if (r.thread.turns.at(-1)?.status === 'inProgress')
      throw Error('上轮执行状态未确认，请先检查原会话')
    return chat
  }
  // CLI 0.148 keeps the writer lock after thread/unsubscribe. End only this
  // turn's process, leaving the history client and parallel turns connected.
  private release(id: string) {
    const writer = this.writers.get(id)
    if (
      !writer ||
      this.starting.has(id) ||
      this.find(id)?.turn ||
      this.state.pending.some((p) => p.thread === id)
    )
      return
    this.writers.delete(id)
    const pending = writer
      .stop()
      .catch(() => {
        const chat = this.find(id)
        if (chat)
          upsert(chat, {
            id: randomUUID(),
            kind: 'error',
            text: '关闭会话连接失败，请检查占用状态。',
          })
        this.changed()
      })
      .finally(() => this.releasing.delete(id))
    this.releasing.set(id, pending)
  }
  private attach(id: string, writer: CodexAdapter) {
    this.writers.set(id, writer)
    writer.on('notification', (n) => {
      if (
        this.writers.get(id) !== writer ||
        !n.params ||
        !('threadId' in n.params) ||
        n.params.threadId !== id
      )
        return
      this.event(n)
    })
    writer.on('disconnected', () => {
      if (this.writers.get(id) !== writer) return
      this.writers.delete(id)
      for (const card of this.state.pending)
        if (card.thread === id) this.clear(card.id)
      const chat = this.find(id)
      if (chat) {
        chat.turn = undefined
        upsert(chat, {
          id: randomUUID(),
          kind: 'error',
          text: '执行连接已断开，请核对会话历史后再发送。',
        })
      }
      this.changed()
    })
  }
  private ask(request: ServerRequest): Promise<unknown> {
    const id = randomUUID()
    let card: Pending
    if (request.method === 'item/commandExecution/requestApproval') {
      const p = request.params
      card = {
        id,
        thread: p.threadId,
        title: '允许执行命令？',
        details: [p.command, p.cwd, p.reason].filter(Boolean).join('\n'),
      }
    } else if (request.method === 'item/fileChange/requestApproval') {
      const p = request.params
      const details = this.find(p.threadId)?.messages?.find(
        (i) => i.id === p.itemId,
      )?.details
      card = {
        id,
        thread: p.threadId,
        title: '允许修改文件？',
        details:
          [p.grantRoot, p.reason, details].filter(Boolean).join('\n') ||
          '项目文件变更',
      }
    } else if (request.method === 'item/tool/requestUserInput') {
      card = {
        id,
        thread: request.params.threadId,
        title: '需要补充信息',
        details: '',
        questions: request.params.questions,
      }
    } else if (request.method === 'item/permissions/requestApproval')
      return Promise.resolve({ permissions: {}, scope: 'turn' })
    else return Promise.reject(Error('Unsupported request'))
    const turn = request.params.turnId
    if (!turn || this.find(card.thread)?.turn !== turn)
      return Promise.reject(Error('请求已过期'))
    card.turn = turn
    this.state.pending.push(card)
    this.changed()
    return new Promise((resolve) => this.replies.set(id, { resolve, request }))
  }
  private clear(id: string) {
    this.replies.delete(id)
    this.state.pending = this.state.pending.filter((p) => p.id !== id)
    this.changed()
  }
  private event(n: ServerNotification) {
    if (
      n.method === 'account/rateLimits/updated' &&
      this.state.account &&
      n.params.rateLimits.primary
    ) {
      this.state.account.remaining =
        100 - n.params.rateLimits.primary.usedPercent
      this.changed()
      return
    }
    if (n.method === 'account/login/completed' && !n.params.success) {
      this.failed(new Error(n.params.error || '登录已取消'))
      return
    }
    if (
      n.method === 'account/login/completed' ||
      n.method === 'account/updated'
    ) {
      if (!this.loading) {
        this.loading = true
        this.refresh()
          .catch((e) => this.failed(e))
          .finally(() => {
            this.loading = false
          })
      }
      return
    }
    if (n.method === 'serverRequest/resolved') {
      for (const [id, p] of this.replies)
        if (
          p.request.id === n.params.requestId &&
          'threadId' in p.request.params &&
          p.request.params.threadId === n.params.threadId
        )
          this.clear(id)
      return
    }
    if (
      !n.params ||
      !('threadId' in n.params) ||
      typeof n.params.threadId !== 'string'
    )
      return
    const c = this.find(n.params.threadId)
    if (!c) return
    if ('turnId' in n.params && n.params.turnId && n.params.turnId !== c.turn)
      return
    switch (n.method) {
      case 'turn/started':
        c.turn = n.params.turn.id
        break
      case 'turn/completed': {
        const t = n.params.turn
        if (c.turn !== t.id) return
        c.turn = undefined
        if (this.starting.has(c.id)) this.starting.set(c.id, t.id)
        if (t.error || t.status === 'interrupted')
          upsert(c, {
            id: t.id,
            kind: 'error',
            text: t.error?.message ?? '已停止本轮执行',
          })
        for (const [id, p] of this.replies)
          if (
            'turnId' in p.request.params &&
            p.request.params.turnId === t.id &&
            p.request.params.threadId === c.id
          )
            this.clear(id)
        this.release(c.id)
        break
      }
      case 'item/started':
      case 'item/completed':
        addItem(c, n.params.item)
        break
      case 'item/commandExecution/outputDelta': {
        const item = c.messages?.find((i) => i.id === n.params.itemId)
        if (item)
          item.details = ((item.details ?? '') + n.params.delta).slice(-12000)
        break
      }
      case 'item/agentMessage/delta': {
        const { itemId, delta } = n.params
        const item = c.messages?.find((i) => i.id === itemId)
        if (item) item.text += delta
        else upsert(c, { id: itemId, kind: 'assistant', text: delta })
        break
      }
      case 'thread/name/updated':
        if (n.params.threadName) c.title = n.params.threadName
        break
      default:
        return
    }
    this.changed()
  }
  async execute(a: RuntimeAction): Promise<{ id?: string; url?: string }> {
    if (a.type === 'retry') {
      await this.start()
      return {}
    }
    if (a.type === 'login') {
      if (this.state.status !== 'login') throw Error('当前无需登录')
      const r = await this.adapter.request('account/login/start', {
        type: 'chatgpt',
      })
      if (r.type !== 'chatgpt') throw Error('登录不可用')
      return { url: r.authUrl }
    }
    if (this.stopping) throw Error('工作台正在关闭')
    if (a.type === 'reply') {
      const p = this.replies.get(a.id)
      if (!p) throw Error('请求已处理')
      const card = this.state.pending.find((i) => i.id === a.id)!
      if (!card || this.find(card.thread)?.turn !== card.turn)
        throw Error('请求已过期')
      if (card.questions) {
        const answers = Object.fromEntries(
          card.questions.map((q) => [
            q.id,
            { answers: a.allow ? [a.answers?.[q.id] ?? ''] : [] },
          ]),
        )
        p.resolve({ answers })
      } else p.resolve({ decision: a.allow ? 'accept' : 'decline' })
      this.clear(a.id)
      return {}
    }
    if (a.type === 'history') {
      if (this.state.status !== 'ready') throw Error('连接尚未就绪')
      await this.history()
      return {}
    }
    if (a.type === 'stop') {
      if (this.find(a.id)?.turn !== a.turn) throw Error('该轮已结束')
      const writer = this.writers.get(a.id)
      if (!writer) throw Error('该轮已结束')
      await writer.request('turn/interrupt', {
        threadId: a.id,
        turnId: a.turn,
      })
      return {}
    }
    if (this.state.status !== 'ready') throw Error('连接尚未就绪')
    const key = a.id ?? 'new'
    if (this.busy.has(key)) throw Error('操作进行中')
    this.busy.add(key)
    let sending: string | undefined
    let writer: CodexAdapter | undefined
    try {
      if (a.type === 'rename') {
        const c = this.find(a.id)
        if (!c) throw Error('会话不存在')
        await this.adapter.request('thread/name/set', {
          threadId: a.id,
          name: a.title,
        })
        c.title = a.title
        this.changed()
        return {}
      }
      if (a.type === 'open') {
        await this.open(a.id)
        return { id: a.id }
      }
      const model = this.state.models.find((m) => m.id === a.model)
      if (!model?.efforts.includes(a.effort))
        throw Error('模型或推理强度不可用')
      const text = a.context ?? a.text
      if (a.id && !this.find(a.id)) throw Error('找不到该项目的会话')
      if (a.id && this.writers.has(a.id)) throw Error('请等待当前回复结束')
      writer = new CodexAdapter({
        ...this.runtime,
        cwd: this.cwd,
        timeoutMs: 60000,
        onRequest: async (r) => {
          if (
            !sending ||
            this.writers.get(sending) !== writer ||
            !('threadId' in r.params) ||
            r.params.threadId !== sending
          )
            throw Error('会话请求不匹配')
          return this.ask(r)
        },
      })
      this.launching.add(writer)
      await writer.start()
      let chat: Chat
      if (a.id) chat = await this.open(a.id, writer)
      else {
        const { thread } = await writer.request('thread/start', {
          cwd: this.cwd,
          model: a.model,
          approvalPolicy: 'on-request',
        })
        this.index.record(thread.id)
        chat = {
          id: thread.id,
          engine: 'codex',
          title: a.text.slice(0, 48),
          updated: thread.updatedAt,
          messages: [],
        }
        this.state.chats.unshift(chat)
      }
      if (chat.turn) throw Error('请等待当前回复结束')
      if (this.stopping || this.state.status !== 'ready')
        throw Error('工作台正在关闭或连接已断开')
      sending = chat.id
      this.launching.delete(writer)
      this.attach(chat.id, writer)
      this.starting.set(chat.id, undefined)
      chat.updated = Date.now() / 1000
      chat.model = a.model
      chat.effort = a.effort
      const { turn } = await writer.request('turn/start', {
        threadId: chat.id,
        model: a.model,
        effort: a.effort,
        input: [{ type: 'text', text, text_elements: [] }],
      })
      // The reply and turn notifications can arrive in either order.
      if (
        this.writers.get(chat.id) === writer &&
        this.starting.get(chat.id) !== turn.id
      )
        chat.turn = turn.id
      this.changed()
      return { id: chat.id }
    } catch (e) {
      if (e instanceof Error && /already has an active writer/i.test(e.message))
        throw Error(
          '该会话正由 Codex Desktop 或其他客户端占用，请在对方释放会话后再发送。',
        )
      throw e
    } finally {
      this.busy.delete(key)
      if (sending) {
        this.starting.delete(sending)
        this.release(sending)
      } else if (writer && this.launching.delete(writer) && !this.stopping) {
        await writer.stop()
      }
    }
  }
}

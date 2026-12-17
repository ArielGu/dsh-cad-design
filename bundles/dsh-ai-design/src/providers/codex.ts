import { z } from 'zod'
import type { ServerNotification } from '@dsh/codex-adapter/protocol/ServerNotification'
import type { TurnStartParams } from '@dsh/codex-adapter/protocol/v2/TurnStartParams'
import type { ThreadStartResponse } from '@dsh/codex-adapter/protocol/v2/ThreadStartResponse'
import type { DynamicToolFunctionSpec } from '@dsh/codex-adapter/protocol/v2/DynamicToolFunctionSpec'
import type { JsonValue } from '@dsh/codex-adapter/protocol/serde_json/JsonValue'
import { CodexAdapter } from './adapter.ts'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

type Profile = { model: string; effort: string; instructions: string }
type Client = Pick<CodexAdapter, 'on' | 'off' | 'request' | 'start' | 'stop'>
type Options = {
  codexHome?: string
  create?: (options: ConstructorParameters<typeof CodexAdapter>[0]) => Client
}
type Input = { id: string; text: string }
type Delta = (text: string) => void
type Request = {
  scope: { session: string }
  message: Input
  profile: Profile
  signal?: AbortSignal
  delta?: Delta
  onThread?: (info: {
    id: string
    model: string
    effort: string
    resumed: boolean
  }) => void
  onTurn?: Delta
}
type Inference = {
  cwd: string
  codexHome?: string
  instructions: string
  text: string
  signal: AbortSignal
  outputSchema: JsonValue
  delta?: Delta
  onModel?: Delta
}
type Observation = Omit<Inference, 'outputSchema'> & {
  tools: DynamicToolFunctionSpec[]
  handle: (tool: string, args: JsonValue) => Promise<unknown[]>
  onThread: (id: string, model: string) => Promise<void>
  onTurn: Delta
  threadId?: string
}
const resultSchema = z.object({
  answer: z.string(),
  turnId: z.string(),
  threadId: z.string(),
})
const stateSchema = z.object({
  threadId: z.string().min(1).optional(),
  messages: z.record(
    z.string(),
    z.discriminatedUnion('status', [
      z.object({
        status: z.literal('completed'),
        fingerprint: z.string(),
        result: resultSchema,
      }),
      z.object({
        status: z.enum(['running', 'cancelled', 'failed']),
        fingerprint: z.string(),
      }),
    ]),
  ),
})

export const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function save(path: string, value: unknown) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
  renameSync(temp, path)
}
export function userInput(
  messages: {
    role: string
    source?: { kind: string }
    id?: string
    content: { type: string; text?: string }[]
  }[],
) {
  const rows = messages
    .slice(messages.findLastIndex((m) => m.role === 'assistant') + 1)
    .filter((m) => m.role === 'user' && m.source?.kind === 'user')
  const m = rows[0]
  if (
    rows.length !== 1 ||
    !m.id ||
    m.content.length !== 1 ||
    m.content[0].type !== 'text' ||
    !m.content[0].text?.trim()
  )
    throw Error('Ambiguous user input')
  return { id: m.id, text: m.content[0].text }
}
export function refuse(method: string) {
  if (
    [
      'item/commandExecution/requestApproval',
      'item/fileChange/requestApproval',
    ].includes(method)
  )
    return { decision: 'decline' }
  if (method === 'item/permissions/requestApproval')
    return { permissions: {}, scope: 'turn' }
  throw Error('Unsupported request')
}

async function turn(
  client: Client,
  params: TurnStartParams,
  signal: AbortSignal,
  delta: Delta,
  onTurn: Delta,
  dynamic = false,
) {
  const threadId = params.threadId
  let turnId: string | undefined,
    answer = '',
    partial = '',
    finished = false
  const seen = new Set()
  let resolve!: (value: { answer: string; turnId: string }) => void,
    reject!: (reason: Error) => void
  const done = new Promise<{ answer: string; turnId: string }>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  function stop() {
    if (finished) return
    finished = true
    if (turnId)
      void client
        .request('turn/interrupt', { threadId, turnId })
        .catch(() => {})
    reject(Error('Review interrupted'))
  }
  function rememberTurn(id: string) {
    if (!finished && !turnId && id) {
      turnId = id
      try {
        onTurn(id)
      } catch {
        stop()
      }
    }
  }
  function event({ method, params: p }: ServerNotification) {
    if (!p || typeof p !== 'object' || !('threadId' in p)) return
    if (finished || p?.threadId !== threadId) return
    if (method === 'turn/started') rememberTurn(p.turn.id)
    if (
      !turnId ||
      ('turnId' in p ? p.turnId : 'turn' in p ? p.turn.id : undefined) !==
        turnId
    )
      return
    if (
      (method === 'item/started' || method === 'item/completed') &&
      !(dynamic && p.item.type === 'dynamicToolCall') &&
      !['userMessage', 'agentMessage', 'reasoning', 'plan'].includes(
        p.item.type,
      )
    )
      return stop()
    if (method === 'item/agentMessage/delta') {
      partial += p.delta
      delta(p.delta)
    }
    if (
      method === 'item/completed' &&
      p.item.type === 'agentMessage' &&
      !seen.has(p.item.id)
    ) {
      seen.add(p.item.id)
      answer = p.item.text
    }
    if (method === 'turn/completed') {
      finished = true
      if (p.turn.status === 'completed' && (answer || partial))
        resolve({ answer: answer || partial, turnId })
      else reject(Error('Review incomplete'))
    }
  }
  client.on('notification', event)
  client.on('disconnected', stop)
  signal.addEventListener('abort', stop, { once: true })
  try {
    if (signal.aborted) stop()
    else
      client.request('turn/start', params).then((r) => {
        rememberTurn(r.turn.id)
      }, stop)
    return await done
  } finally {
    client.off('notification', event)
    client.off('disconnected', stop)
    signal.removeEventListener('abort', stop)
  }
}

export function createProvider(
  dir: string,
  { codexHome, create = (options) => new CodexAdapter(options) }: Options = {},
) {
  const active = new Map<string, AbortController>()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  async function run({
    scope,
    message,
    profile,
    signal,
    delta = () => {},
    onThread = () => {},
    onTurn = () => {},
  }: Request) {
    signal?.throwIfAborted()
    const key = hash([scope, profile])
    const fingerprint = hash(message.text)
    const id = hash(message.id)
    const path = join(dir, key + '.json')
    const state = stateSchema.parse(
      existsSync(path)
        ? JSON.parse(readFileSync(path, 'utf8'))
        : { messages: {} },
    )
    if (!message.id || !message.text || !scope.session)
      throw Error('Missing input')
    if (active.has(key)) throw Error('Thread busy')
    const prior = state.messages[id]
    if (prior) {
      if (prior.fingerprint !== fingerprint || prior.status !== 'completed')
        throw Error('Message already claimed')
      if (prior.result.threadId !== state.threadId)
        throw Error('Unexpected cached thread')
      return { ...prior.result, cached: true }
    }
    if (Object.values(state.messages).some((m) => m.status === 'running'))
      throw Error('Unresolved previous turn')
    const controller = new AbortController()
    const abort = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(150000),
      ...(signal ? [signal] : []),
    ])
    abort.throwIfAborted()
    const cwd = join(dir, key)
    mkdirSync(cwd, { recursive: true, mode: 0o700 })
    const client = create({
      signal: abort,
      flushReviewOnAbort: true,
      cwd,
      codexHome,
      onRequest: async (request) => {
        controller.abort()
        return refuse(request.method)
      },
    })
    const { model, effort } = profile
    active.set(key, controller)
    try {
      await client.start()
      abort.throwIfAborted()
      if (
        (await client.request('account/read', { refreshToken: false })).account
          ?.type !== 'chatgpt'
      )
        throw Error('ChatGPT required')
      const options = threadOptions(cwd, profile)
      const resumed = !!state.threadId
      const r = await (resumed
        ? client.request('thread/resume', {
            ...options,
            threadId: state.threadId!,
          })
        : client.request('thread/start', options))
      const threadId = r.thread.id
      checkThread(r, cwd, profile)
      if (resumed && threadId !== state.threadId)
        throw Error('Unexpected thread')
      abort.throwIfAborted()
      state.threadId = threadId
      state.messages[id] = { status: 'running', fingerprint }
      save(path, state)
      onThread({ id: threadId, model, effort, resumed })
      const response = await turn(
        client,
        {
          threadId,
          model,
          effort,
          input: [{ type: 'text', text: message.text, text_elements: [] }],
        },
        abort,
        delta,
        onTurn,
      )
      abort.throwIfAborted()
      const result = { ...response, threadId }
      state.messages[id] = { status: 'completed', fingerprint, result }
      save(path, state)
      return result
    } catch (e) {
      if (state.messages[id]?.status === 'running') {
        state.messages[id].status = abort.aborted ? 'cancelled' : 'failed'
        save(path, state)
      }
      throw e
    } finally {
      try {
        await client.stop()
      } finally {
        active.delete(key)
      }
    }
  }
  return {
    run,
    stop() {
      for (const c of active.values()) c.abort()
    },
  }
}
export function apply(ctx: {
  provide(name: 'dshCodex', provider: ReturnType<typeof createProvider>): void
  effect(fn: () => () => void, label: string): void
}) {
  if (!process.env.DSH_REVIEW) throw Error('缺少 DSH_REVIEW')
  const provider = createProvider(join(process.env.DSH_REVIEW, 'threads'), {
    codexHome: process.env.DSH_CODEX_HOME,
  })
  ctx.provide('dshCodex', provider)
  ctx.effect(() => () => provider.stop(), 'stop drawing provider')
}

function threadOptions(cwd: string, { model, effort, instructions }: Profile) {
  return {
    cwd,
    model,
    approvalPolicy: 'never' as const,
    sandbox: 'read-only' as const,
    developerInstructions: instructions,
    config: {
      model_reasoning_effort: effort,
      web_search: 'disabled',
      project_doc_max_bytes: 0,
      features: {
        shell_tool: false,
        apps: false,
        multi_agent: false,
        plugins: false,
      },
    },
  }
}
function checkThread(
  r: ThreadStartResponse,
  cwd: string,
  { model, effort }: Profile,
) {
  if (
    !r.thread.id ||
    r.model !== model ||
    r.reasoningEffort !== effort ||
    r.thread.cwd !== cwd ||
    r.sandbox?.type !== 'readOnly' ||
    r.sandbox.networkAccess !== false ||
    r.approvalPolicy !== 'never' ||
    r.instructionSources?.length
  )
    throw Error('Unsafe thread settings')
}

// DSH owns the history and the tool loop. No Codex conversation is resumed here.
export async function infer({
  cwd,
  codexHome,
  instructions,
  text,
  outputSchema,
  signal,
  delta,
  onModel,
}: Inference) {
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const stop = new AbortController()
  const abort = AbortSignal.any([
    stop.signal,
    AbortSignal.timeout(150000),
    ...(signal ? [signal] : []),
  ])
  abort.throwIfAborted()
  const client = new CodexAdapter({
    signal: abort,
    cwd,
    codexHome,
    onRequest: async (request) => {
      stop.abort()
      return refuse(request.method)
    },
  })
  try {
    await client.start()
    if (
      (await client.request('account/read', { refreshToken: false })).account
        ?.type !== 'chatgpt'
    )
      throw Error('Codex 需要使用 ChatGPT 登录')
    const catalog = await client.request('model/list', {})
    const entry = catalog.data.find((m) => m.isDefault)
    if (!entry) throw Error('Codex 缺少默认模型')
    const profile = {
      model: entry.model,
      effort: entry.defaultReasoningEffort,
      instructions,
    }
    abort.throwIfAborted()
    const r = await client.request('thread/start', {
      ...threadOptions(cwd, profile),
      ephemeral: true,
    })
    checkThread(r, cwd, profile)
    onModel?.(profile.model)
    abort.throwIfAborted()
    return (
      await turn(
        client,
        {
          threadId: r.thread.id,
          model: profile.model,
          effort: profile.effort,
          outputSchema,
          input: [{ type: 'text', text, text_elements: [] }],
        },
        abort,
        delta ?? (() => {}),
        () => {},
      )
    ).answer
  } finally {
    await client.stop()
  }
}

// Only a packet-scoped adapter may expose these capabilities. Native commands
// and project mutation remain disabled, as for the main inference thread.
export async function observe({
  cwd,
  codexHome,
  signal,
  instructions,
  text,
  tools,
  handle,
  onThread,
  onTurn,
  threadId,
}: Observation) {
  mkdirSync(cwd, { recursive: true, mode: 0o700 })
  const abort = AbortSignal.any([signal, AbortSignal.timeout(1800000)])
  let current: string | undefined, active: string | undefined
  const client = new CodexAdapter({
    signal: abort,
    cwd,
    codexHome,
    experimentalTools: true,
    onRequest: async ({ method, params }) => {
      if (method !== 'item/tool/call') return refuse(method)
      if (
        !current ||
        params.threadId !== current ||
        !active ||
        params.turnId !== active ||
        !tools.some((t) => t.name === params.tool)
      )
        throw Error('Foreign tool call')
      abort.throwIfAborted()
      try {
        return {
          success: true,
          contentItems: await handle(params.tool, params.arguments),
        }
      } catch (e) {
        return {
          success: false,
          contentItems: [
            {
              type: 'inputText',
              text: (e instanceof Error ? e.message : 'Tool failed').slice(
                0,
                300,
              ),
            },
          ],
        }
      }
    },
  })
  try {
    abort.throwIfAborted()
    await client.start()
    if (
      (await client.request('account/read', { refreshToken: false })).account
        ?.type !== 'chatgpt'
    )
      throw Error('ChatGPT required')
    const entry = (await client.request('model/list', {})).data.find(
      (m) => m.isDefault,
    )
    if (!entry) throw Error('Codex 缺少默认模型')
    const profile = { model: entry.model, effort: 'high', instructions }
    const options = threadOptions(cwd, profile)
    const response = threadId
      ? await client.request('thread/resume', { ...options, threadId })
      : await client.request('thread/start', {
          ...options,
          dynamicTools: tools,
        })
    checkThread(response, cwd, profile)
    current = response.thread.id
    if (threadId && threadId !== current) throw Error('Profile changed')
    await onThread(current, entry.model)
    return await turn(
      client,
      {
        threadId: current,
        model: entry.model,
        effort: 'high',
        input: [{ type: 'text', text, text_elements: [] }],
      },
      abort,
      () => {},
      (id) => {
        active = id
        onTurn(id)
      },
      true,
    )
  } finally {
    await client.stop()
  }
}

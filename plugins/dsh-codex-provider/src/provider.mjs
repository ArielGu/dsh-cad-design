import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

export const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function save(path, value) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
  renameSync(temp, path)
}
export function userInput(messages) {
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
export function refuse(method) {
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

async function turn(client, params, signal, delta) {
  const threadId = params.threadId
  let turnId,
    answer = '',
    partial = '',
    finished = false
  const seen = new Set()
  let resolve, reject
  const done = new Promise((ok, fail) => {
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
  function event({ method, params: p }) {
    if (finished || p?.threadId !== threadId) return
    if (method === 'turn/started') turnId ??= p.turn.id
    if (!turnId || (p.turnId ?? p.turn?.id) !== turnId) return
    if (
      (method === 'item/started' || method === 'item/completed') &&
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
        turnId ??= r.turn.id
      }, stop)
    return await done
  } finally {
    client.off('notification', event)
    client.off('disconnected', stop)
    signal.removeEventListener('abort', stop)
  }
}

export function createProvider(
  dir,
  { codexHome, create = (options) => new CodexAdapter(options) } = {},
) {
  const active = new Map()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  async function run({
    scope,
    message,
    profile,
    signal,
    delta = () => {},
    onThread = () => {},
  }) {
    const key = hash([scope, profile])
    const fingerprint = hash(message.text)
    const id = hash(message.id)
    const path = join(dir, key + '.json')
    const state = existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8'))
      : { messages: {} }
    if (!message.id || !message.text || !scope.session)
      throw Error('Missing input')
    if (active.has(key)) throw Error('Thread busy')
    const prior = state.messages[id]
    if (prior) {
      if (prior.fingerprint !== fingerprint || prior.status !== 'completed')
        throw Error('Message already claimed')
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
      cwd,
      codexHome,
      onRequest: async (request) => {
        controller.abort()
        return refuse(request.method)
      },
    })
    const { model, effort, instructions } = profile
    active.set(key, controller)
    try {
      await client.start()
      abort.throwIfAborted()
      if (
        (await client.request('account/read', { refreshToken: false })).account
          ?.type !== 'chatgpt'
      )
        throw Error('ChatGPT required')
      const options = {
        cwd,
        model,
        approvalPolicy: 'never',
        sandbox: 'read-only',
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
      const resumed = !!state.threadId
      const r = await (resumed
        ? client.request('thread/resume', {
            ...options,
            threadId: state.threadId,
          })
        : client.request('thread/start', options))
      const threadId = r.thread.id
      if (
        !threadId ||
        (resumed && threadId !== state.threadId) ||
        r.model !== model ||
        r.reasoningEffort !== effort ||
        r.thread.cwd !== cwd ||
        r.sandbox?.type !== 'readOnly' ||
        r.sandbox.networkAccess !== false ||
        r.approvalPolicy !== 'never' ||
        r.instructionSources?.length
      )
        throw Error('Unsafe thread settings')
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
export function apply(ctx) {
  const provider = createProvider(join(process.env.DSH_REVIEW, 'threads'), {
    codexHome: process.env.DSH_CODEX_HOME,
  })
  ctx.provide('dshCodex', provider)
  ctx.effect(() => () => provider.stop(), 'stop drawing provider')
}

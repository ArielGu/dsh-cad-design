import { z } from 'zod'
import type { Run } from '@dsh/shared/types/workflow'
import type { ReviewHost } from '../runtime/host.ts'
import type { createProvider } from '../providers/codex.ts'
import { reviewTeam } from './loader.ts'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

type Team = z.infer<typeof reviewTeam>
type Binding = Parameters<ReviewHost['drawingAgents']['bind']>[0]
type Provider = ReturnType<typeof createProvider>
type Input = ReturnType<typeof reviewInput>
const jobSchema = z.object({
  request: z.string(),
  attempt: z.number().int(),
  stage: z.string(),
  version: z.string(),
  inputHash: z.string(),
  inputs: z.array(
    z.object({
      slot: z.string(),
      sha256: z.string(),
      revision: z.string().optional(),
    }),
  ),
  from: z.string(),
  role: z.string(),
  skillHash: z.string(),
  scopeHash: z.string(),
  policyHash: z.string(),
  origin: z.enum(['agent', 'panel']),
  callId: z.string().optional(),
  status: z.enum([
    'running',
    'completed',
    'interrupted',
    'cancelled',
    'failed',
  ]),
  text: z.string(),
  deltas: z.number(),
  verification: z
    .array(z.object({ slot: z.string(), sha256: z.string() }))
    .optional(),
  threadId: z.string().optional(),
  turnId: z.string().optional(),
  recipient: z.string().optional(),
})
type Job = z.infer<typeof jobSchema>

const hash = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex')
export function reviewInput(team: Team, run?: Run | null) {
  if (
    !run ||
    run.issue ||
    run.block?.stage !== team.stage ||
    run.stages.some((s) => s.issue) ||
    run.files.some((f) => f.issue) ||
    run.stages.find((s) => s.id === team.stage)?.status !== 'pending'
  )
    throw Error('Review unavailable')
  const inputs = team.required.map((slot) => {
    const f = run.files.find((f) => f.slot === slot)
    if (!f || f.issue) throw Error('Missing input')
    return { slot, sha256: f.sha256, revision: f.revision }
  })
  return {
    stage: team.stage,
    version: run.version,
    packVersion: run.packVersion,
    block: run.block.code,
    completed: run.stages
      .filter((s) => s.status === 'completed')
      .map((s) => s.id),
    inputs,
  }
}
export function coordinator({
  team,
  dir,
  provider,
  project,
  session,
  service,
  changed,
}: Binding & { team: Team; dir: string; provider: Provider }) {
  const reviewRole = team.roles.find((r) => r.name === 'review')
  const coordinatorRole = team.roles.find(
    (r) => r.name === 'project-orchestrator',
  )
  if (
    !coordinatorRole ||
    !reviewRole ||
    team.permissions.tools.length ||
    team.permissions.writes ||
    team.permissions.inheritHistory ||
    team.permissions.network
  )
    throw Error('Invalid review policy')
  const reviewer = reviewRole,
    owner = coordinatorRole
  const policyHash = hash([
    reviewer,
    team.permissions,
    team.packHash,
    team.skillHash,
  ])
  const path = join(dir, hash([session, project]) + '.review.json')
  const claim = (request: string) =>
    join(dir, hash([session, project, request]) + '.claim')
  let job: Job | null = existsSync(path)
    ? jobSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
    : null
  let active:
    { controller: AbortController; promise?: Promise<void> } | undefined
  function persist() {
    const tmp = path + '.' + randomUUID()
    writeFileSync(tmp, JSON.stringify(job), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, path)
  }
  if (job?.status === 'running') {
    job.status = 'interrupted'
    job.text = ''
    persist()
  }
  function snapshot() {
    const run = service.snapshot().run
    if (
      !job ||
      !run ||
      run.version !== job.version ||
      run.files.some((f) => f.issue)
    )
      return null
    if (job.skillHash !== team.skillHash || job.policyHash !== policyHash)
      return null
    if (job.scopeHash !== hash([session, project, run.key])) return null
    try {
      if (hash(reviewInput(team, run)) !== job.inputHash) return null
    } catch {
      return null
    }
    return job
  }
  async function execute(
    controller: AbortController,
    input: Input,
    scope: Parameters<Provider['run']>[0]['scope'],
    authorized: () => boolean,
    job: Job,
  ) {
    const { signal } = controller
    try {
      // Only the coordinator reads the approved input. No bytes or paths enter the thread.
      const verified = []
      for (const ref of input.inputs) {
        signal.throwIfAborted()
        const f = service.snapshot().run?.files.find((f) => f.slot === ref.slot)
        if (!f || f.sha256 !== ref.sha256) throw Error('Stale input')
        const read = await service.file(f.id)
        if (!read || read.file.sha256 !== ref.sha256)
          throw Error('Invalid receipt')
        verified.push({ slot: ref.slot, sha256: ref.sha256 })
      }
      signal.throwIfAborted()
      if (!authorized()) throw Error('Review access expired')
      job.verification = verified
      persist()
      const result = await provider.run({
        scope,
        profile: reviewer,
        message: {
          id: job.request,
          text:
            '主会话委派独立的只读阻塞复核，仅根据下面的结构化摘要判断是否具备进入方案校核的前提。当前不是正式验收，不运行工具、不访问文件、不写交接。不推断缺少的几何数据。用中文简述判断、可核对的证据、缺失材料和下一步，限180字。\n' +
            JSON.stringify(input),
        },
        signal,
        onThread: ({ id }) => {
          job.threadId = id
          persist()
        },
        onTurn: (id) => {
          job.turnId = id
          persist()
        },
        delta: (text) => {
          if (!signal.aborted) {
            job.text += text
            job.deltas++
            changed()
          }
        },
      })
      await service.refresh()
      if (
        signal.aborted ||
        !authorized() ||
        hash(reviewInput(team, service.snapshot().run)) !== job.inputHash
      )
        throw Error('Invalidated')
      Object.assign(job, {
        status: 'completed',
        text: result.answer,
        turnId: result.turnId,
        threadId: result.threadId,
        recipient: owner.name,
      })
    } catch {
      job.status = signal.aborted ? 'cancelled' : 'failed'
      job.text = ''
    } finally {
      active = undefined
      persist()
      changed()
    }
  }
  function start(
    request: string,
    version: string,
    callId?: string,
    authorized = () => true,
  ) {
    if (!/^[0-9a-f-]{36}$/.test(request ?? '')) return false
    const run = service.snapshot().run
    if (!run || run.version !== version) return false
    if (job?.request === request)
      return job.status !== 'interrupted' && !!snapshot()
    if (existsSync(claim(request))) return false
    if (active || job?.status === 'completed' || job?.status === 'interrupted')
      return false
    let input
    try {
      input = reviewInput(team, run)
    } catch {
      return false
    }
    const attempt = (job?.attempt ?? 0) + 1
    const scope = {
      project,
      session,
      run: run.key,
      stage: input.stage,
      role: reviewer.name,
      attempt,
      version,
    }
    try {
      writeFileSync(
        claim(request),
        JSON.stringify({ scope, inputHash: hash(input) }),
        { flag: 'wx', mode: 0o600 },
      )
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'EEXIST') return false
      throw e
    }
    job = {
      request,
      attempt,
      stage: input.stage,
      version,
      inputHash: hash(input),
      inputs: input.inputs,
      from: owner.name,
      role: reviewer.name,
      skillHash: team.skillHash,
      scopeHash: hash([session, project, run.key]),
      policyHash,
      origin: callId ? 'agent' : 'panel',
      callId,
      status: 'running',
      text: '',
      deltas: 0,
    }
    persist()
    const controller = new AbortController()
    active = { controller }
    active.promise = execute(controller, input, scope, authorized, job)
    changed()
    return true
  }
  function cancel(request: string) {
    if (!active || request !== job?.request) return false
    active.controller.abort()
    return true
  }
  // Only a panel action can explicitly retry a failed attempt. All concurrent
  // tool calls observe the same job, including across transport reconnects.
  async function requestReview(
    args: Record<string, unknown>,
    signal: AbortSignal,
    callId: string,
    authorized: () => boolean,
  ) {
    if (
      !callId ||
      Object.keys(args).some((k) => !['stage', 'version'].includes(k))
    )
      throw Error('Invalid review arguments')
    signal.throwIfAborted()
    await service.refresh()
    signal.throwIfAborted()
    const run = service.snapshot().run
    if (
      !authorized() ||
      !run ||
      args.stage !== team.stage ||
      args.version !== run.version
    )
      throw Error('复核未授权或输入已过期')
    const owned = !job
    if (owned && !start(randomUUID(), args.version, callId, authorized))
      throw Error('当前材料不允许复核')
    const current = snapshot()
    if (!current) throw Error('复核材料已变化')
    // An observer can abandon its own wait without cancelling another caller's job.
    let stop!: () => void
    const stopped = new Promise<void>((resolve) => {
      stop = resolve
    })
    const abort = () => {
      if (owned) cancel(current.request)
      stop()
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      if (active) await Promise.race([active.promise, stopped])
      signal.throwIfAborted()
      if (!authorized() || snapshot() !== current)
        throw Error('复核会话或材料失效')
      const {
        request,
        status,
        stage,
        version,
        role,
        threadId,
        turnId,
        text,
        inputHash,
      } = current
      return {
        request,
        status,
        stage,
        version,
        role,
        inputHash,
        threadId: threadId ?? '',
        turnId: turnId ?? '',
        opinion: status === 'completed' ? text : '',
        reused: !owned,
      }
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }
  return {
    requestReview,
    start,
    cancel,
    snapshot,
    validate() {
      if (active && !snapshot()) active.controller.abort()
    },
    async close() {
      active?.controller.abort()
      await active?.promise
    },
  }
}

export const inject = ['dshCodex']
export function apply(ctx: {
  dshCodex: Provider
  provide(name: 'drawingAgents', value: ReviewHost['drawingAgents']): void
}) {
  const dir = process.env.DSH_REVIEW
  if (!dir) throw Error('缺少 DSH_REVIEW')
  const team = reviewTeam.parse(
    JSON.parse(readFileSync(join(dir, 'team.json'), 'utf8')),
  )
  ctx.provide('drawingAgents', {
    bind(options) {
      if (options.packHash !== team.packHash) throw Error('Role pack mismatch')
      return coordinator({ ...options, dir, team, provider: ctx.dshCodex })
    },
  })
}

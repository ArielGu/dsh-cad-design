import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
export function reviewInput(team, run) {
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
}) {
  const reviewer = team.roles.find((r) => r.name === 'review')
  const owner = team.roles.find((r) => r.name === 'project-orchestrator')
  if (
    !owner ||
    !reviewer ||
    team.permissions.tools.length ||
    team.permissions.writes ||
    team.permissions.inheritHistory ||
    team.permissions.network
  )
    throw Error('Invalid review policy')
  const path = join(dir, hash([session, project]) + '.review.json')
  const claim = (request) =>
    join(dir, hash([session, project, request]) + '.claim')
  let job = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
  let active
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
    if (job.skillHash !== team.skillHash) return null
    try {
      if (hash(reviewInput(team, run)) !== job.inputHash) return null
    } catch {
      return null
    }
    return job
  }
  async function execute(controller, input, scope) {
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
  function start(request, version) {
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
      if (e.code === 'EEXIST') return false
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
      status: 'running',
      text: '',
      deltas: 0,
    }
    persist()
    const controller = new AbortController()
    active = { controller }
    active.promise = execute(controller, input, scope)
    changed()
    return true
  }
  function cancel(request) {
    if (!active || request !== job.request) return false
    active.controller.abort()
    return true
  }
  return {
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
export function apply(ctx) {
  const dir = process.env.DSH_REVIEW
  const team = JSON.parse(readFileSync(join(dir, 'team.json'), 'utf8'))
  ctx.provide('drawingAgents', {
    bind(options) {
      if (options.packHash !== team.packHash) throw Error('Role pack mismatch')
      return coordinator({ ...options, dir, team, provider: ctx.dshCodex })
    },
  })
}

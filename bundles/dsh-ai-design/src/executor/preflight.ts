import { z } from 'zod'
import type { DrawingPin } from '../types/drawing.ts'
import { join, resolve, relative } from 'node:path'
import { readFile, realpath } from 'node:fs/promises'
import { digest, safeFile, readPinnedRun, verified } from '@dsh/server'
import { parse } from 'yaml'
import { uv, python } from './process.ts'

const packSchema = z.looseObject({
  agent_execution: z.object({
    stage_operators: z.record(z.string(), z.string()),
  }),
  production_safety: z.object({
    entrypoint: z.string(),
    package_release_scope: z.string().optional(),
  }),
  skill_bindings: z.record(z.string(), z.string()),
  domain_skills: z.array(z.object({ name: z.string(), skill: z.string() })),
  fixed_knowledge: z.record(
    z.string(),
    z.object({ status: z.string(), path: z.string(), sha256: z.string() }),
  ),
  command_registry: z.record(
    z.string(),
    z.object({ owner_skill: z.string(), implementation: z.string() }),
  ),
  stage_contracts: z.object({
    design_target_ceiling: z.object({
      required_inputs: z.array(z.object({ slot: z.string() })),
    }),
  }),
})
export const orchestrator =
  'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py'
export const stage = 'design_target_ceiling'

export async function checked(root: string, file: string, expected?: string) {
  const { absolute } = await safeFile(root, file)
  const body = await readFile(absolute)
  if (expected && digest(body) !== expected)
    throw Error('Evidence hash mismatch')
  return body
}

export async function preflight(
  root: string,
  pin: DrawingPin,
  signal?: AbortSignal,
) {
  if (
    (await realpath(root)) !== root ||
    pin.drawing !== 'ceiling_layout' ||
    pin.pack !== 'ceiling_layout_pack'
  )
    throw Error('Invalid project')
  const run = await readPinnedRun(root, pin)
  const dir = join('.codex/tasks', pin.task, 'runs', pin.run)
  const base = join(root, 'domain_skill_packs', pin.pack)
  const pack = packSchema.parse(
    parse(
      (
        await checked(root, join(base, 'manifest.yaml'), pin.packHash)
      ).toString(),
    ),
  )
  if (
    pack.agent_execution.stage_operators[stage] !== 'coordinator' ||
    pack.production_safety.entrypoint !== 'scripts/run_ceiling_design.py'
  )
    throw Error('Unexpected Pack routing')
  const skill = pack.skill_bindings.target_design
  if (
    !pack.domain_skills.some(
      (d) => d.name === 'design-target-ceiling' && d.skill === skill,
    )
  )
    throw Error('Skill not bound')
  const skillHash = digest(
    await checked(root, resolve(base, skill), pin.skillHash),
  )
  const keys = Object.entries(pack.fixed_knowledge)
  if (!keys.length) throw Error('Missing knowledge')
  for (const [, item] of keys) {
    const path = resolve(base, item.path)
    if (
      !relative(root, path).startsWith('knowledge_base/') ||
      item.status !== 'accepted' ||
      !item.sha256
    )
      throw Error('Unapproved knowledge')
    await checked(root, path, item.sha256)
  }
  // Resolve exact accepted slots from the pinned handoff; never rediscover
  // an input by basename or start a producer when verification fails.
  const inputs = []
  for (const { slot } of pack.stage_contracts[stage].required_inputs) {
    const matches = run.files.filter((f) => f.slot === slot)
    if (matches.length !== 1) throw Error('Missing or ambiguous shared input')
    const [f] = matches
    if (
      f.group !== 'output' ||
      !f.stage ||
      !run.stages.some((s) => s.id === f.stage && s.status === 'completed')
    )
      throw Error('Missing handoff')
    await verified(root, f)
    inputs.push({ slot, revision: f.revision, sha256: f.sha256 })
  }
  if (!inputs.length) throw Error('Missing required inputs')
  const cache = await uv(root, ['cache', 'dir'], { signal })
  if (
    cache.code !== 0 ||
    resolve(root, cache.stdout) !== join(root, '.uv-cache')
  )
    throw Error('Unexpected uv cache')
  await checked(root, orchestrator, pin.orchestratorHash)
  return {
    run,
    pack,
    dir,
    base,
    skillHash,
    inputs,
    knowledgeCount: keys.length,
  }
}

export async function inspectRecovery(
  root: string,
  pin: DrawingPin,
  signal?: AbortSignal,
) {
  const info = await preflight(root, pin, signal)
  const { code, data } = await python(
    root,
    orchestrator,
    ['inspect-stage-recovery', '--run', info.dir, '--stage', stage],
    { signal },
  )
  const context = z
    .object({
      project_root: z.string(),
      run_directory: z.string(),
      drawing_type: z.string(),
    })
    .parse(data.recovery_context)
  if (
    code !== 0 ||
    data.status !== 'audited' ||
    data.stage !== stage ||
    context.project_root !== root ||
    context.run_directory !== join(root, info.dir) ||
    context.drawing_type !== pin.drawing
  )
    throw Error('Unverified recovery')
  return { ...info, audit: data }
}

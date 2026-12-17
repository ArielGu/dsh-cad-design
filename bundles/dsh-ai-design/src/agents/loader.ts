import { z } from 'zod'
import type { DrawingPin } from '../types/drawing.ts'
import { readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { parse } from 'smol-toml'
import { parse as yaml } from 'yaml'
import { loadProfiles, names } from './presets.ts'

const packSchema = z.object({
  agent_execution: z.object({
    inherit_parent_history: z.boolean(),
    stage_operators: z.object({ design_target_ceiling: z.string() }),
    stage_profiles: z.object({ review_target_ceiling_design: z.string() }),
  }),
  skill_bindings: z.looseObject({ target_design: z.string() }),
  domain_skills: z.array(z.object({ skill: z.string(), name: z.string() })),
  stage_contracts: z.object({
    design_target_ceiling: z.object({
      required_inputs: z.array(z.object({ slot: z.string().min(1) })),
    }),
  }),
})
const configSchema = z.object({
  default_permissions: z.string(),
  permissions: z.record(z.string(), z.unknown()),
})
const permissions = z.object({
  network: z.object({ enabled: z.boolean() }),
  filesystem: z.object({
    ':workspace_roots': z.object({ '.codex': z.string() }),
  }),
})
export const reviewTeam = z.object({
  roles: z.array(
    z.object({
      name: z.string(),
      model: z.string().min(1),
      effort: z.string().min(1),
      instructions: z.string().min(1),
    }),
  ),
  permissions: z.object({
    source: z.string(),
    network: z.literal(false),
    writes: z.literal(false),
    tools: z.tuple([]),
    inheritHistory: z.literal(false),
  }),
  packHash: z.string(),
  skillHash: z.string(),
  stage: z.string(),
  required: z.array(z.string()),
})

const digest = (text: string) => createHash('sha256').update(text).digest('hex')
export function loadTeam(project: string, source: string, pin: DrawingPin) {
  const packDir = join(source, 'domain_skill_packs', pin.pack)
  const raw = readFileSync(join(packDir, 'manifest.yaml'), 'utf8')
  if (digest(raw) !== pin.packHash) throw Error('Unexpected Pack')
  const pack = packSchema.parse(yaml(raw))
  const roles = loadProfiles(project).map((p, i) => {
    if (
      p.name !== names[i] ||
      !p.developer_instructions?.trim() ||
      !p.model ||
      !p.model_reasoning_effort
    )
      throw Error('Invalid role')
    return {
      name: p.name,
      model: p.model.replace(/^openai\./, ''),
      effort: p.model_reasoning_effort,
      instructions: p.developer_instructions,
    }
  })
  const config = configSchema.parse(
    parse(readFileSync(join(source, '.codex/config.toml'), 'utf8')),
  )
  const perms = permissions.parse(
    config.permissions[config.default_permissions],
  )
  const policy = pack.agent_execution
  if (
    perms.network.enabled !== false ||
    perms.filesystem[':workspace_roots']['.codex'] !== 'read' ||
    policy.inherit_parent_history !== false ||
    policy.stage_operators.design_target_ceiling !== 'coordinator' ||
    policy.stage_profiles.review_target_ceiling_design !==
      'ceiling_design_review'
  )
    throw Error('Unexpected permissions or routing')
  // Register only the Pack's bindings. Load just the current blocked stage's instructions.
  const bindings = pack.skill_bindings
  const skill = bindings.target_design
  if (
    !pack.domain_skills.some(
      (s) => s.skill === skill && s.name === 'design-target-ceiling',
    ) ||
    skill !== 'skills/design-target-ceiling/SKILL.md'
  )
    throw Error('Missing design skill')
  const path = resolve(packDir, skill)
  if (realpathSync(path) !== path) throw Error('Invalid skill path')
  const instructions = readFileSync(path, 'utf8')
  if (!instructions.includes('name: design-target-ceiling'))
    throw Error('Invalid skill')
  return {
    roles,
    bindings,
    packHash: pin.packHash,
    skillHash: digest(instructions),
    permissions: {
      source: config.default_permissions,
      network: false,
      writes: false,
      tools: [],
      inheritHistory: false,
    },
    stage: 'design_target_ceiling',
    required: pack.stage_contracts.design_target_ceiling.required_inputs.map(
      (i) => i.slot,
    ),
  }
}

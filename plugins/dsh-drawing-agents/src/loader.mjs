import { readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { parse } from 'smol-toml'
import { parse as yaml } from 'yaml'
import { loadProfiles, names } from './index.mjs'

const digest = (text) => createHash('sha256').update(text).digest('hex')
export function loadTeam(project, source, pin) {
  const packDir = join(source, 'domain_skill_packs', pin.pack)
  const raw = readFileSync(join(packDir, 'manifest.yaml'), 'utf8')
  if (digest(raw) !== pin.packHash) throw Error('Unexpected Pack')
  const pack = yaml(raw)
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
  const config = parse(readFileSync(join(source, '.codex/config.toml'), 'utf8'))
  const perms = config.permissions[config.default_permissions]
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

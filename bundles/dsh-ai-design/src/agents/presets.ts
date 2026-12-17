import { z } from 'zod'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'smol-toml'

const profile = z.looseObject({
  name: z.string(),
  model: z.string().min(1),
  model_reasoning_effort: z.string().min(1),
  developer_instructions: z.string().min(1),
})
export const names = [
  'review',
  'generation',
  'export',
  'project-orchestrator',
  'reference-learning',
  'target-adaptation',
]
export function loadProfiles(project: string) {
  return names.map((n) =>
    profile.parse(
      parse(
        readFileSync(resolve(project, '.codex/agents', n + '.toml'), 'utf8'),
      ),
    ),
  )
}
export function presets(
  profiles: { name: string; developer_instructions: string }[],
) {
  return profiles.map((profile) => ({
    id: 'preset-' + profile.name,
    name: '@deepseek-ai/dsh-agent-preset',
    config: {
      id: profile.name,
      order: 10 + names.indexOf(profile.name),
      plugins: [
        {
          id: 'persona',
          name: '@deepseek-ai/dsh-persona',
          config: {
            prefix: profile.developer_instructions,
            complete: true,
            includeRuntimeContext: false,
          },
        },
      ],
    },
  }))
}

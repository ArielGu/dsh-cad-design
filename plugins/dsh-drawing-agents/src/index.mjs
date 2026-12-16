import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'smol-toml'
export const names = [
  'review',
  'generation',
  'export',
  'project-orchestrator',
  'reference-learning',
  'target-adaptation',
]
export function loadProfiles(project) {
  return names.map((n) =>
    parse(readFileSync(resolve(project, '.codex/agents', n + '.toml'), 'utf8')),
  )
}
export function presets(profiles) {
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

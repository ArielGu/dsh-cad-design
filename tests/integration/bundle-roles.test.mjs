import { expect, test } from 'vitest'
import { specialists } from '../../bundles/dsh-ai-design/src/agents/specialists.ts'
import { names } from 'dsh-drawing-agents'
import { parse } from 'yaml'
import { readFileSync } from 'node:fs'

const team = {
  roles: names.map((name) => ({
    name,
    instructions: 'instructions for ' + name,
  })),
  permissions: {
    tools: [],
    writes: false,
    network: false,
    inheritHistory: false,
  },
}

test('only the default coordinator gets the drawing tools', () => {
  const [registry, insert] = parse(
    readFileSync(
      'bundles/dsh-ai-design/presets/project-orchestrator.patch.yml',
      'utf8',
    ),
  )
  const owner = insert.insert[0].config
  const roles = specialists(team)
  expect(registry.config.default).toBe('project-orchestrator')
  expect(owner.id).toBe(registry.config.default)
  expect(owner.plugins.map((p) => p.name)).toContain('dsh-ai-design/tools')
  expect([owner, ...roles].map((r) => r.id).sort()).toEqual([...names].sort())
  for (const role of roles) {
    expect(role.plugins.map((p) => p.name)).toEqual([
      '@deepseek-ai/dsh-persona',
    ])
    expect(role.plugins[0].config.prefix).toContain(
      'instructions for ' + role.id,
    )
    expect(role.plugins[0].config.includeRuntimeContext).toBe(false)
  }
})
test('rejects untrusted role definitions and expanded permissions', () => {
  for (const change of [
    { writes: true },
    { network: true },
    { tools: ['shell'] },
    { inheritHistory: true },
  ]) {
    expect(() =>
      specialists({ ...team, permissions: { ...team.permissions, ...change } }),
    ).toThrow()
  }
  expect(() => specialists({ ...team, roles: team.roles.slice(1) })).toThrow()
})

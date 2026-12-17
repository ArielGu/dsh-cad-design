import { parameters, toolArguments } from '../src/tools/arguments.ts'
import { expect, test, vi } from 'vitest'
import type { RunPin } from '@dsh/server'
import { pinSchema, toolNames } from '../src/types/drawing.ts'
import { personaSchema, teamSchema } from '../src/types/agent.ts'
import { apply as registerTools } from '../src/tools/registry.ts'

const pin = {
  task: 'task',
  store: 'store',
  run: 'run-1',
  drawing: 'ceiling_layout',
  version: 'a'.repeat(64),
  pack: 'ceiling_layout_pack',
  packHash: 'b'.repeat(64),
  packVersion: '1.0.0',
} satisfies RunPin

test('binding validates path segments and retains optional recovery evidence', () => {
  const value = { ...pin, receiptHash: 'c'.repeat(64), extension: 'preserved' }
  expect(pinSchema.parse(value)).toEqual(value)
  for (const patch of [
    { run: '../other' },
    { store: '' },
    { task: 'a/b' },
    { version: 'x' },
    { packHash: '0'.repeat(63) },
    { receiptHash: 'bad' },
  ]) {
    expect(pinSchema.safeParse({ ...pin, ...patch }).success).toBe(false)
  }
})
test('role and preset contracts reject extra tools', () => {
  const permission = {
    writes: false,
    network: false,
    inheritHistory: false,
    tools: ['shell'],
  }
  expect(
    teamSchema.safeParse({ roles: [], permissions: permission }).success,
  ).toBe(false)
  const persona = {
    id: 'persona',
    name: '@deepseek-ai/dsh-persona',
    config: { prefix: 'review', complete: true, includeRuntimeContext: false },
  }
  const config = { id: 'review', order: 10, plugins: [persona] }
  expect(personaSchema.safeParse(config).success).toBe(true)
  expect(
    personaSchema.safeParse({ ...config, plugins: [persona, { id: 'shell' }] })
      .success,
  ).toBe(false)
})
test('all runtime registrations match the model allowlist across isolated modes', () => {
  const names = new Set<string>()
  try {
    for (const mode of [
      undefined,
      'DSH_DRAWING_PRODUCTION',
      'DSH_DRAWING_TEST_RUN',
      'DSH_CODEX_HOME',
    ]) {
      for (const key of [
        'DSH_DRAWING_PRODUCTION',
        'DSH_DRAWING_TEST_RUN',
        'DSH_CODEX_HOME',
      ])
        vi.stubEnv(key, key === mode ? '1' : undefined)
      const active: string[] = []
      registerTools({
        drawingReader: async () => {
          throw Error('unexpected execution')
        },
        agents: { get: () => undefined },
        tools: { register: (tool: { name: string }) => active.push(tool.name) },
      })
      expect(active).toContain('drawing_get_run')
      expect(active.includes('drawing_publish_approved')).toBe(
        mode === 'DSH_DRAWING_PRODUCTION',
      )
      expect(active.includes('drawing_apply_approved_candidate')).toBe(
        mode === 'DSH_DRAWING_TEST_RUN',
      )
      for (const name of active) names.add(name)
    }
    expect([...names].sort()).toEqual([...toolNames].sort())
  } finally {
    vi.unstubAllEnvs()
  }
})

test('every drawing call rejects extra project, path, role and approval arguments', () => {
  const fixtures: Record<string, unknown> = {
    version: pin.version,
    stage: 'prepare_target_ceiling',
    candidate: pin.packHash,
    request: '797ace83-60b9-4c31-81fa-76e00d9babd4',
    perimeter: '',
    walls: ['WALL'],
    columns: [],
    doors: [],
    labels: [],
    candidates: [],
  }
  for (const name of toolNames) {
    const args = Object.fromEntries(
      Object.keys(parameters(name)).map((key) => [key, fixtures[key]]),
    )
    expect(toolArguments(name, args, pin.version)).toEqual(args)
    for (const extra of [
      { project: 'p' },
      { run: 'other' },
      { path: '../file' },
      { role: 'review' },
      { approved: true },
      { decision: 'approve' },
    ]) {
      expect(() =>
        toolArguments(name, { ...args, ...extra }, pin.version),
      ).toThrow()
    }
    if (name !== 'drawing_get_run')
      expect(() => toolArguments(name, args, pin.packHash)).toThrow(/过期/)
  }
})
test('rejects invalid approval references, hashes and layer array members', () => {
  expect(() =>
    toolArguments('drawing_publish_approved', {
      version: pin.version,
      candidate: pin.packHash,
      request: 'approved',
    }),
  ).toThrow()
  expect(() =>
    toolArguments('drawing_request_confirmation', { version: 'latest' }),
  ).toThrow()
  expect(() =>
    toolArguments('drawing_prepare_ceiling', {
      version: pin.version,
      perimeter: '',
      walls: [1],
      columns: [],
      doors: [],
      labels: [],
      candidates: [],
    }),
  ).toThrow()
})

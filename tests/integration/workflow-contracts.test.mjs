import { test, expect } from 'vitest'
import {
  uv,
  pythonEntry,
} from '../../bundles/dsh-ai-design/src/executor/process.ts'
import {
  proofSchema,
  validation,
  reportSchema,
} from '../../bundles/dsh-ai-design/src/workflow/receipts.ts'
import { visionArguments } from '../../bundles/dsh-ai-design/src/workflow/packet.ts'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
test('frozen execution and verified release require distinct evidence', () => {
  const hash = 'a'.repeat(64)
  const check = { status: 'pass', run_id: 'test' }
  const frozen = {
    kind: 'frozen_execution',
    fingerprint: hash,
    manifest_sha256: hash,
  }
  expect(proofSchema.parse(frozen)).toEqual(frozen)
  expect(validation.parse({ check, release: frozen }).release).toEqual(frozen)
  const record = {
    status: 'pass',
    exit_code: 0,
    manifest_sha256: hash,
    release_fingerprint: hash,
    receipt: 'record',
    compatibility: { status: 'pass' },
  }
  expect(validation.parse({ check, release: record }).release).toEqual(record)
  for (const release of [
    { ...record, exit_code: 1 },
    { ...record, receipt: undefined },
    { ...frozen, fingerprint: 'bad' },
  ])
    expect(validation.safeParse({ check, release }).success).toBe(false)
  for (const checks of [{}, { verified: false }])
    expect(
      reportSchema.safeParse({ checks, summary: { blocking_finding_count: 0 } })
        .success,
    ).toBe(false)
})
test('visual tools enforce their own schemas', () => {
  expect(
    visionArguments('read_input', { name: 'plan', offset: 0, pointer: '/' })
      .tool,
  ).toBe('read_input')
  for (const [name, args] of [
    ['shell', {}],
    ['view_plans', { path: 'other' }],
    ['read_input', { name: 'x', offset: -1, pointer: '/' }],
    ['add_json', { name: 'test', json: '{}', path: 'x' }],
  ])
    expect(() => visionArguments(name, args)).toThrow()
})
test('uv times out, limits output and excludes provider credentials', async () => {
  for (const file of ['front.py', 'production.py'])
    expect(existsSync(pythonEntry(file))).toBe(true)
  const run = (program, timeout) =>
    uv(tmpdir(), ['run', '--no-project', 'python', '-c', program], { timeout })
  await expect(run('import time;time.sleep(10)', 300)).rejects.toThrow(
    'timeout',
  )
  await expect(run("print('x'*9000000)", 10000)).rejects.toThrow('output_limit')
  const res = await run(
    "import os; print([k for k in ('CODEX_HOME','DSH_MAIN_CODEX_HOME','DEEPSEEK_API_KEY') if k in os.environ])",
    10000,
  )
  expect(res.stdout).toBe('[]')
}, 25000)

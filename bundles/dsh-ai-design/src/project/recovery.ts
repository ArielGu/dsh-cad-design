import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { digest, safeFile } from '@dsh/server'
import { inspectRecovery } from '../executor/index.ts'
import { z } from 'zod'
import type { DrawingPin } from '../types/drawing.ts'
const auditSchema = z.looseObject({
  stage: z.string(),
  manifest_stage_status: z.literal('pending'),
  failure_receipt_valid: z.literal(true),
  handoff: z.strictObject({
    declared: z.literal(false),
    exists: z.literal(false),
  }),
  retry_safe: z.boolean(),
  retry_ready: z.boolean(),
  repair_validation_confirmed: z.boolean(),
  repair_validation_kind: z.string(),
  residual_files: z
    .array(z.object({ path: z.string(), exists: z.literal(true) }))
    .length(1),
})
const receiptSchema = z.object({
  run_id: z.string(),
  mode: z.literal('production'),
  status: z.literal('blocked'),
  failure_kind: z.string(),
  promotable: z.literal(false),
  findings: z.array(z.object({ code: z.string(), blocking: z.boolean() })),
})
export async function recoveryEvidence(
  cwd: string,
  pin: DrawingPin,
  signal?: AbortSignal,
) {
  for (const hash of [pin.skillHash, pin.orchestratorHash, pin.receiptHash])
    assert.match(hash ?? '', /^[a-f0-9]{64}$/)
  const {
    run,
    audit: rawAudit,
    dir,
    knowledgeCount,
    inputs,
    skillHash,
  } = await inspectRecovery(cwd, pin, signal)
  const audit = auditSchema.parse(rawAudit)
  assert(run.block && run.block.stage === audit.stage)
  const [{ path, exists }] = audit.residual_files
  assert(
    exists &&
      !path.split('/').some((part) => !part || part === '.' || part === '..') &&
      path.startsWith(dir + '/artifacts/target/ceiling_design-') &&
      path.endsWith('/execution.json'),
  )
  const raw = await readFile((await safeFile(cwd, path)).absolute)
  const execution = digest(raw)
  assert.equal(execution, pin.receiptHash)
  const receipt = receiptSchema.parse(JSON.parse(raw.toString()))
  assert.equal(receipt.run_id, pin.run)
  assert.equal(receipt.failure_kind, run.block.kind)
  assert.equal(
    run.files.some((f) => f.group === 'final'),
    false,
  )
  // Only expose aggregate codes from the verified receipt, never target IDs or CAD data.
  const counts = new Map<string, number>()
  for (const { code, blocking } of receipt.findings) {
    if (!blocking) continue
    assert.match(code, /^[A-Z0-9_]+$/)
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }
  const findings = Array.from(counts, ([code, count]) => ({ code, count }))
  return {
    cwd,
    run,
    execution,
    audit,
    findings,
    knowledgeCount,
    inputs,
    skillHash,
  }
}

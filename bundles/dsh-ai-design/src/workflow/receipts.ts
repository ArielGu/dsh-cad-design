import { z } from 'zod'
import { confirmation } from './gate.ts'

export const sha = z.string().regex(/^[a-f0-9]{64}$/)
const hash = z.object({ sha256: sha })
const file = hash.extend({ path: z.string().min(1) })
const files = z.record(z.string(), file)
const frozen = z.object({
  kind: z.literal('frozen_execution'),
  fingerprint: sha,
  manifest_sha256: sha,
})
export const proofSchema = z.union([frozen, file.extend({ fingerprint: sha })])
export const releaseRecord = z.looseObject({
  status: z.literal('pass'),
  manifest_sha256: sha,
  release_fingerprint: hash,
})
export const validation = z.object({
  check: z.object({ status: z.literal('pass'), run_id: z.string() }),
  release: z.union([
    frozen,
    z.object({
      status: z.literal('pass'),
      exit_code: z.literal(0),
      manifest_sha256: sha,
      compatibility: z.object({ status: z.literal('pass') }),
      receipt: z.string(),
      release_fingerprint: sha,
    }),
  ]),
})
export const manifestSchema = z.object({
  run: z.object({ status: z.string() }),
  workflow_contract: z.object({
    production_execution: z.object({ fingerprint: sha }),
  }),
  accepted_artifacts: files,
  confirmations: z.array(confirmation),
  stages: z.array(z.object({ id: z.string(), handoff_sha256: sha.nullish() })),
})
export const packageSchema = z.object({
  combined_overlay: hash,
  base_dxf: hash,
  summary: z.object({ fixture_count: z.number().int().positive() }),
})
export const cadSchema = z.object({
  source_bindings: z.object({ design_package: hash, design_review: hash }),
  summary: packageSchema.shape.summary,
  outputs: z.record(z.string(), hash),
})
export const reportSchema = z.object({
  summary: z.object({ blocking_finding_count: z.literal(0) }),
  checks: z
    .record(z.string(), z.literal(true))
    .refine((v) => Object.keys(v).length > 0),
})
export const deliveryIndex = z.object({ drawings: files })
export const deliverySchema = z.object({
  task_id: z.string(),
  run_id: z.string(),
  handoff_sha256: sha,
  files,
})

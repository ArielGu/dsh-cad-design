import { z } from 'zod'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

const input = z.object({ sha256: z.string() })
export const confirmation = z.object({ id: z.string(), review_input: input })
export const candidateSchema = z.object({
  schema: z.string(),
  design_package_sha256: z.string(),
  status: z.string(),
  findings: z.array(z.unknown()),
  confirmation_items: z.array(z.unknown()),
  human_acceptance: z
    .object({
      status: z.string(),
      review_decision_id: z.string(),
      review_input: input,
    })
    .nullish(),
})
type GateState = {
  candidate: z.infer<typeof candidateSchema>
  version: string
  files: Record<string, { sha256: string }>
  confirmations: z.infer<typeof confirmation>[]
  pending: boolean
}

// Neither tool availability nor a passing technical review is a human decision.
export function gate(
  pin: { candidate: string; review: string; version: string },
  decisionId: string,
  { candidate, version, files, confirmations, pending }: GateState,
) {
  const design = files['target-ceiling-design-package']
  assert.equal(design.sha256, pin.candidate)
  assert.equal(candidate.design_package_sha256, pin.candidate)
  assert.equal(candidate.schema, 'target-ceiling-design-review/v2')
  assert.equal(candidate.findings.length, 0)
  assert.equal(candidate.confirmation_items.length, 0)
  if (pending) {
    assert.equal(version, pin.version)
    assert.equal(files['target-ceiling-design-review'].sha256, pin.review)
    assert.equal(candidate.status, 'pass')
    assert.equal(confirmations.length, 0)
  } else {
    assert.equal(candidate.status, 'accepted')
    assert(candidate.human_acceptance)
    assert.equal(candidate.human_acceptance.status, 'accepted')
    assert.equal(candidate.human_acceptance.review_decision_id, decisionId)
    assert.equal(candidate.human_acceptance.review_input.sha256, pin.review)
    assert.equal(confirmations.length, 1)
    assert.equal(confirmations[0].id, decisionId)
    assert.equal(confirmations[0].review_input.sha256, pin.review)
  }
}

export async function claimOnce(path: string, identity: unknown) {
  try {
    await writeFile(path, JSON.stringify(identity), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST'))
      throw error
    throw Error(
      'Existing application request. Inspect the project receipt before recovery.',
    )
  }
}

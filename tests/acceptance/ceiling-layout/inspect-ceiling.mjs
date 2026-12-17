import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { recoveryEvidence } from '../../../bundles/dsh-ai-design/src/project/recovery.ts'
import pin from '../../../configs/projects/tanshili.json' with { type: 'json' }
export async function inspectCeiling(signal) {
  const result = await recoveryEvidence(resolve(pin.source), pin, signal)
  const { knowledgeCount, inputs, run, audit } = result
  assert.equal(knowledgeCount, 10)
  assert.deepEqual(inputs, [
    {
      slot: 'ceiling-analysis-bundle',
      revision: 'v002',
      sha256:
        '0424bca0489874724800d8ba002f0a77038404d8e51bbe8f3f055b90c6551f7e',
    },
  ])
  const stage = 'design_target_ceiling'
  assert.deepEqual(run.block, {
    stage,
    code: 'TARGET_CEILING_LAYOUT_VALIDATION_BLOCKED',
    kind: 'business_validation_failure',
  })
  assert.equal(audit.retry_safe, false)
  assert.equal(audit.retry_ready, false)
  assert.equal(audit.repair_validation_required, true)
  assert.equal(audit.repair_validation_kind, 'stage_validator')
  assert.equal(audit.repair_validation_confirmed, false)

  return result
}

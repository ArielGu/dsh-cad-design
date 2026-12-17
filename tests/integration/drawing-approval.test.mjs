import { test, expect } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gate, claimOnce } from '../../bundles/dsh-ai-design/src/workflow/gate.ts'
const pin = { candidate: 'candidate', version: 'v', review: 'review' }
const review_input = { sha256: pin.review }
const pending = {
  version: 'v',
  files: {
    'target-ceiling-design-package': { sha256: 'candidate' },
    'target-ceiling-design-review': review_input,
  },
  candidate: {
    schema: 'target-ceiling-design-review/v2',
    design_package_sha256: 'candidate',
    status: 'pass',
    findings: [],
    confirmation_items: [],
  },
  pending: true,
  confirmations: [],
}
const approved = {
  ...pending,
  pending: false,
  confirmations: [{ id: 'owner', review_input }],
  candidate: {
    ...pending.candidate,
    status: 'accepted',
    human_acceptance: {
      status: 'accepted',
      review_decision_id: 'owner',
      review_input,
    },
  },
}
test('human decision binds the exact candidate and review once', () => {
  gate(pin, 'owner', pending)
  gate(pin, 'owner', approved)
  for (const state of [
    { ...pending, pending: false },
    { ...approved, confirmations: [] },
    {
      ...approved,
      confirmations: approved.confirmations.concat(approved.confirmations),
    },
    { ...pending, version: 'old' },
    {
      ...approved,
      candidate: { ...approved.candidate, design_package_sha256: 'old' },
    },
    {
      ...approved,
      candidate: { ...approved.candidate, findings: [{ blocking: true }] },
    },
  ]) {
    expect(() => gate(pin, 'owner', state)).toThrow()
  }
})
test('interrupted application remains claimed across a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drawing-claim-'))
  try {
    const path = join(dir, 'claim.json')
    await claimOnce(path, pin)
    await expect(claimOnce(path, pin)).rejects.toThrow(/Existing/)
    expect(JSON.parse(await readFile(path))).toEqual(pin)
  } finally {
    await rm(dir, { recursive: true })
  }
})

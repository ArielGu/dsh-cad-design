// Copied outside the repository and run against each installed version.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bindTestRun } from './home/profiles/web/node_modules/dsh-ai-design/executor.mjs'

const { root, pin, step, candidate } = JSON.parse(process.argv[2])
const service = await bindTestRun(root, pin)
const subject = { role: 'project-orchestrator', session: 'sandbox-history' }
const panel = service.panel(subject)
const agent = service.agent(subject)
const args = { version: pin.version, candidate }
if (step === 'generate') {
  const generated = await agent(
    'drawing_generate_candidate',
    { version: pin.version },
    'generate',
  )
  assert.equal(generated.status, 'completed')
  console.log(generated.candidate)
} else {
  const apply = 'drawing_apply_approved_candidate'
  if (step === 'approve') {
    assert.equal(
      (await panel('drawing_validate_candidate', args, 'validate')).status,
      'completed',
    )
    await assert.rejects(agent(apply, args, 'apply'), /Approval/)
    await service.approve('owner', candidate)
    assert.equal((await agent(apply, args, 'apply')).status, 'completed')
  }
  await assert.rejects(service.approve('owner', candidate))
  assert.equal((await panel(apply, args, 'again')).status, 'completed')
  assert.deepEqual(
    (await service.history()).map((h) => h.origin),
    ['agent', 'panel', 'agent'],
  )
  assert.equal(
    await readFile(join(root, 'calls'), 'utf8'),
    'run_ceiling_design\nreview_target_ceiling_design\napply_target_ceiling_layout\n',
  )
}

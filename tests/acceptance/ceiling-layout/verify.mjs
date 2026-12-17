// Read-only post-install check against the actual store index. Do not rebuild
// the Bundle or infer success from a CLI exit code.
import { readFile, realpath, mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { digest, verified, safeFile } from '@dsh/server'
import pin from './project.json' with { type: 'json' }
import expected from '../../../docs/ai/h9-evidence.json' with { type: 'json' }
import { gate } from '../../../bundles/dsh-ai-design/src/workflow/gate.ts'

const root = await realpath('../store-drawing-agent-project')
const run = join('.codex/tasks', pin.task, 'runs', pin.run)
const archive = await readFile('releases/dsh-ai-design-0.4.0.tgz')
assert.equal(digest(archive), pin.bundle)
const scratch = await mkdtemp(join(tmpdir(), 'h9-verify-'))
const bytes = async (file) => readFile((await safeFile(root, file)).absolute)
async function bound(ref) {
  const body = await bytes(ref.path)
  assert.equal(digest(body), ref.sha256)
  return body
}
try {
  execFileSync('tar', ['-xzf', '-', '-C', scratch], {
    input: archive,
    env: { ...process.env, LC_ALL: 'C' },
  })
  const { preflight } = await import(
    pathToFileURL(join(scratch, 'package/executor.mjs'))
  )
  const raw = await bytes(join(run, 'manifest.yaml'))
  const version = digest(raw)
  assert.equal(version, expected.version)
  const m = parse(raw.toString())
  assert.equal(
    m.workflow_contract.production_execution.fingerprint,
    pin.execution,
  )
  assert.equal(
    digest(
      await bytes(
        'core_skills/connect-and-annotate-electrical-groups/scripts/fixture_continuity.py',
      ),
    ),
    pin.continuity,
  )
  const info = await preflight(root, { ...pin, version })
  assert.equal(info.run.status, 'completed')
  assert.equal(info.run.stages.length, 7)
  assert(
    info.run.stages.every(
      (stage) => stage.status === 'completed' && !stage.issue,
    ),
  )
  assert(!info.run.block)
  for (const file of info.run.files) await verified(root, file)
  const files = m.accepted_artifacts
  const accepted = JSON.parse(
    await bound(files['target-ceiling-design-review']),
  )
  gate(pin, 'user-h9-' + pin.candidate.slice(0, 16), {
    candidate: accepted,
    files,
    confirmations: m.confirmations,
    pending: false,
  })
  const index = parse(
    (
      await bytes('.codex/stores/' + pin.store + '/deliverables/index.yaml')
    ).toString(),
  )
  const ref = index.drawings[pin.drawing]
  assert.equal(ref.sha256, expected.receipt)
  const receipt = parse((await bound(ref)).toString())
  assert.equal(receipt.run_id, pin.run)
  assert.equal(receipt.task_id, pin.task)
  assert.equal(receipt.handoff_sha256, m.stages[5].handoff_sha256)
  const outputs = {}
  for (const slot of [
    'final-ceiling-layout-dxf',
    'final-ceiling-layout-preview',
    'final-ceiling-cad-output',
    'final-ceiling-layout-review',
  ]) {
    const file = receipt.files[slot]
    assert.equal(file.sha256, files[slot].sha256)
    await bound(file)
    outputs[slot] = file.sha256
  }
  assert.deepEqual(outputs, expected.outputs)
  const review = JSON.parse(await bound(files['final-ceiling-layout-review']))
  assert.equal(review.status, 'pass')
  assert.equal(review.summary.blocking_finding_count, 0)
  assert(Object.values(review.checks).every((v) => v === true))
  const cad = JSON.parse(await bound(files['final-ceiling-cad-output']))
  assert.equal(cad.source_bindings.design_package.sha256, pin.candidate)
  assert.equal(
    cad.source_bindings.design_review.sha256,
    files['target-ceiling-design-review'].sha256,
  )
  assert.equal(cad.outputs.dxf.sha256, outputs['final-ceiling-layout-dxf'])
  assert.equal(
    cad.outputs.preview.sha256,
    outputs['final-ceiling-layout-preview'],
  )
  const consistency = JSON.parse(
    execFileSync(
      'uv',
      [
        'run',
        '--no-sync',
        'python',
        'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py',
        'inspect-run-consistency',
        '--run',
        run,
      ],
      { cwd: root, timeout: 180000, encoding: 'utf8' },
    ),
  )
  assert.equal(consistency.status, 'pass')
  assert.equal(consistency.issue_count, 0)
  assert.equal(digest(await bytes(join(run, 'manifest.yaml'))), version)
  console.log(
    JSON.stringify(
      {
        status: 'completed',
        version,
        run: pin.run,
        stages: consistency.stages.length,
        issues: consistency.issue_count,
        confirmed: m.confirmations.length,
        receipt: ref.sha256,
        outputs,
        summary: cad.summary,
        checks: review.checks,
      },
      null,
      2,
    ),
  )
} finally {
  await rm(scratch, { recursive: true, force: true })
}

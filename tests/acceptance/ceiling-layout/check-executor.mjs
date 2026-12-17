import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import pin from '../../../configs/projects/tanshili.json' with { type: 'json' }
import { inspectRecovery } from '../../../bundles/dsh-ai-design/dist/package/executor.mjs'

// Compare the release, including the uv process adapter, with the original
// operator invocation. Ignore runtime-specific metadata such as timestamps.
const cwd = resolve(pin.source)
const stage = 'design_target_ceiling'
const baseline = JSON.parse(
  execFileSync(
    'uv',
    [
      'run',
      '--no-sync',
      'python',
      'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py',
      'inspect-stage-recovery',
      '--run',
      join('.codex/tasks', pin.task, 'runs', pin.run),
      '--stage',
      stage,
    ],
    {
      cwd,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        LANG: 'zh_CN.UTF-8',
        PYTHONDONTWRITEBYTECODE: '1',
      },
    },
  ),
)
const { audit, knowledgeCount, inputs } = await inspectRecovery(cwd, pin)
for (const key of [
  'status',
  'stage',
  'manifest_stage_status',
  'failure_receipt_valid',
  'retry_ready',
  'retry_safe',
  'repair_validation_required',
  'repair_validation_kind',
  'repair_validation_confirmed',
  'handoff',
  'residual_files',
]) {
  assert(Object.hasOwn(baseline, key))
  assert.deepEqual(audit[key], baseline[key], key)
}
assert.equal(audit.retry_ready, false)
assert.equal(knowledgeCount, 10)
assert.equal(inputs[0].revision, 'v002')
console.log(
  'Original CLI and built executor agree',
  stage,
  audit.manifest_stage_status,
  audit.repair_validation_kind,
  inputs,
)

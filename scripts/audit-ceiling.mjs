import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'
import { digest, readPinnedRun, safeFile } from '@dsh/server'
import pin from '../configs/projects/tanshili.json' with { type: 'json' }
import { manifest } from './review-project.mjs'

const cwd = resolve(pin.source)
assert.equal(await realpath(cwd), cwd)
const run = await readPinnedRun(cwd, pin)
const stage = 'design_target_ceiling'
assert.deepEqual(run.block, {
  stage,
  code: 'TARGET_CEILING_LAYOUT_VALIDATION_BLOCKED',
  kind: 'business_validation_failure',
})
const dir = dirname(manifest)
const audit = JSON.parse(
  execFileSync(
    'uv',
    [
      'run',
      '--no-sync',
      'python',
      'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py',
      'inspect-stage-recovery',
      '--run',
      dir,
      '--stage',
      stage,
    ],
    {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    },
  ),
)
assert.equal(audit.status, 'audited')
assert.equal(audit.recovery_context.project_root, cwd)
assert.equal(audit.recovery_context.run_directory, join(cwd, dir))
assert.equal(audit.recovery_context.drawing_type, pin.drawing)
assert.equal(audit.stage, stage)
assert.equal(audit.manifest_stage_status, 'pending')
assert.equal(audit.failure_receipt_valid, true)
assert.deepEqual(audit.handoff, { declared: false, exists: false })
assert.equal(audit.retry_safe, false)
assert.equal(audit.retry_ready, false)
assert.equal(audit.repair_validation_required, true)
assert.equal(audit.repair_validation_kind, 'stage_validator')
assert.equal(audit.repair_validation_confirmed, false)
assert.equal(audit.residual_files.length, 1)
const [{ path, exists }] = audit.residual_files
assert(
  exists &&
    path.startsWith(dir + '/artifacts/target/ceiling_design-') &&
    path.endsWith('/execution.json'),
)
const raw = await readFile((await safeFile(cwd, path)).absolute)
const execution = digest(raw)
assert.equal(
  execution,
  '9020f46e926106452a93df6adffbcb816e688fe6502e8cc0f90775f7d2182eeb',
  '生产回执已变化，需重新核对验收基线',
)
const receipt = JSON.parse(raw)
assert.equal(receipt.run_id, pin.run)
assert.equal(receipt.mode, 'production')
assert.equal(receipt.status, 'blocked')
assert.equal(receipt.failure_kind, run.block.kind)
assert.equal(receipt.promotable, false)
assert.equal(
  run.files.some((f) => f.group === 'final'),
  false,
)
console.log('BLOCKED', run.block.code, {
  manifest: run.version,
  pack: pin.packHash,
  execution,
  retryReady: audit.retry_ready,
  required: audit.repair_validation_kind,
})

if (process.argv.includes('--history')) {
  const adapter = new CodexAdapter({ cwd })
  try {
    await adapter.start()
    const ids = new Set()
    const cursors = new Set()
    let cursor = null
    do {
      assert(!cursors.has(cursor))
      cursors.add(cursor)
      const page = await adapter.request('thread/list', {
        cwd,
        limit: 40,
        archived: false,
        sortKey: 'updated_at',
        cursor,
      })
      for (const thread of page.data) if (thread.cwd === cwd) ids.add(thread.id)
      cursor = page.nextCursor
    } while (cursor)
    console.log(
      'Unarchived Codex thread IDs',
      ids.size,
      digest(JSON.stringify([...ids].sort())),
    )
  } finally {
    await adapter.stop()
  }
}

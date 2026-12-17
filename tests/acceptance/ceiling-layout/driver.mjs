import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { readFile, appendFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { digest, safeFile } from '@dsh/server'
import original from './project.json' with { type: 'json' }
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { ceilingWorkflow } from '../../../bundles/dsh-ai-design/src/workflow/ceiling.ts'
import { existsSync } from 'node:fs'

export const base = fileURLToPath(new URL('../../../.h9', import.meta.url))
export const home = join(base, 'runtime/home')
export const root = join(base, 'store-drawing-agent-project')
const installed = join(home, 'profiles/web/node_modules/dsh-ai-design')

const pin = {
  ...original,
  inputHash: '0424bca0489874724800d8ba002f0a77038404d8e51bbe8f3f055b90c6551f7e',
  previewPath: 'artifacts/target/ceiling_design-bfb53095756f179b/combined.png',
}
const review = 'target-ceiling-design-review'
const cli =
  'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py'
const decisionId = 'user-h9-' + pin.candidate.slice(0, 16)
const bundle = await import(pathToFileURL(join(installed, 'executor.mjs')))
const read = async (path) => readFile((await safeFile(root, path)).absolute)
const json = async (path) => JSON.parse(await read(path))
const log = async (row) =>
  appendFile(
    join(base, 'audit.jsonl'),
    JSON.stringify({ time: new Date(), ...row }) + '\n',
    { mode: 0o600 },
  )
async function invoke(script, args, signal) {
  const adapter = fileURLToPath(new URL('ceiling.py', import.meta.url))
  const command = script === cli ? [cli] : [adapter, script]
  const { stdout } = await promisify(execFile)(
    'uv',
    ['run', '--no-sync', 'python', ...command, ...args],
    {
      cwd: root,
      signal,
      timeout: 480000,
      maxBuffer: 8388608,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: 'en_US.UTF-8',
        UV_PROJECT_ENVIRONMENT: join(base, 'verified-env'),
        UV_OFFLINE: '1',
        PYTHONDONTWRITEBYTECODE: '1',
      },
    },
  ).catch(async (error) => {
    await log({
      script,
      action: args[0],
      error: error.stderr?.slice(-1300),
      code: error.code,
    })
    throw Error('Operation stopped. Check private audit before any recovery.')
  })
  const data = JSON.parse(stdout),
    code = 0
  await log({
    script,
    action: args[0],
    status: data.status,
    code,
    handoff: data.handoff_sha256,
  })

  return data
}

async function verifyArchive() {
  assert.equal(
    digest(await readFile(join(base, 'runtime/dsh-ai-design-0.4.0.tgz'))),
    pin.bundle,
  )
}
async function verifyRelease() {
  const release = JSON.parse(
    await readFile(join(base, 'release-after-fix.json')),
  )
  const check = JSON.parse(
    await readFile(join(base, 'consistency.before.json')),
  )
  return { release, check }
}
async function reviewRecovery({
  state,
  release,
  out,
  cad,
  dxf,
  preview,
  report,
}) {
  // A confirmed exception before publication is recoverable once, after
  // independent source revalidation, a repaired release and operator review.
  const proof = JSON.parse(
    await readFile(join(base, 'readiness.verified.json')),
  )
  const recovery = JSON.parse(
    await readFile(join(base, 'recovery-after-fix.json')),
  )
  assert.equal(proof.status, 'pass')
  assert.equal(proof.candidate, pin.candidate)
  assert.equal(proof.approval, state.files[review].sha256)
  assert.equal(recovery.version, state.version)
  assert.equal(recovery.continuity, pin.continuity)
  assert.equal(recovery.release, release.release_fingerprint)
  assert.equal(recovery.rejected.length, 2)
  const rejected = (await readFile(join(base, 'audit.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map(JSON.parse)
    .filter((row) => row.script?.endsWith('/apply_target_ceiling_layout.py'))
  assert.equal(rejected.length, 2)
  for (const [i, name] of [
    'application.request.json',
    'application.recovered.json',
  ].entries()) {
    const previous = join(root, out, name)
    assert.equal((await json(previous)).version, state.version)
    assert.equal(recovery.rejected[i], digest(await read(previous)))
    assert.equal(rejected[i].code, 1)
    assert(
      rejected[i].error.includes(
        i === 0
          ? 'READINESS_RECEIPT_CHANGED_OR_STALE'
          : 'too many values to unpack',
      ),
    )
  }
  assert(
    ![cad, dxf, preview, report].some((path) => existsSync(join(root, path))),
  )

  return 'application.polyline.json'
}
export const { snapshot, advance, verifyDelivery } = ceilingWorkflow({
  root,
  base,
  pin,
  decisionId,
  instance: 'h9-coordinator',
  outputName: 'h9-' + pin.candidate.slice(0, 16),
  decision: process.env.H9_DECISION
    ? {
        id: decisionId,
        candidate: process.env.H9_DECISION,
        review: pin.review,
        reason:
          '用户确认采用此版本，继续正式出图。确认绑定 v004 专业校核及综合预览 ' +
          pin.preview,
      }
    : null,
  invoke,
  log,
  verifyArchive,
  verifyRelease,
  reviewRecovery,
  inspect: bundle.preflight,
})

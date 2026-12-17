import { deliveryReceipt } from '../project/artifacts.ts'
import { z } from 'zod'
import type { DrawingPin } from '../types/drawing.ts'
import { candidateSchema } from './gate.ts'
import {
  sha,
  releaseRecord,
  validation,
  manifestSchema,
  packageSchema,
  cadSchema,
  reportSchema,
  deliveryIndex,
  deliverySchema,
} from './receipts.ts'
import { join, resolve } from 'node:path'
import { mkdir, realpath, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { parse } from 'yaml'
import { digest, verified, safeFile } from '@dsh/server'
import { gate, claimOnce } from './gate.ts'
import { preflight } from '../executor/index.ts'

export type CheckoutRecord = {
  role: string
  project: string
  session: string
  commandId?: string
  callId?: string
}
type Pin = DrawingPin & {
  candidate: string
  review: string
  preview: string
  execution: string
  inputHash: string
  previewPath: string
}
type Snapshot = {
  next?: string
  version: string
  files: z.infer<typeof manifestSchema>['accepted_artifacts']
  pack: Awaited<ReturnType<typeof preflight>>['pack']
  pkg: z.infer<typeof packageSchema>
}
export interface WorkflowOptions {
  root: string
  base: string
  pin: Pin
  instance: string
  outputName: string
  decisionId: string
  decision?: {
    id: string
    candidate: string
    review: string
    reason: string
  } | null
  invoke: (
    script: string,
    args: string[],
    signal: AbortSignal,
  ) => Promise<Record<string, unknown>>
  log: (event: Record<string, unknown>) => Promise<void>
  verifyRelease: (snapshot: Snapshot) => Promise<unknown>
  verifyArchive: () => Promise<void>
  reviewRecovery?: (args: {
    state: Snapshot
    release: z.infer<typeof validation>['release']
    out: string
    cad: string
    dxf: string
    preview: string
    report: string
  }) => Promise<string>
  inspect?: typeof preflight
}
export { gate, claimOnce }
export { registerCheckout } from '../commands/checkout.ts'

// Host-only adapter. Credentials, project paths and signed-off candidate are
// supplied by the trusted host, never by the model or the slash command text.
export function ceilingWorkflow({
  root,
  base,
  pin,
  instance,
  outputName,
  decisionId,
  decision,
  invoke,
  log,
  verifyRelease,
  verifyArchive,
  reviewRecovery,
  inspect = preflight,
}: WorkflowOptions) {
  for (const name of [
    instance,
    outputName,
    pin.task,
    pin.run,
    pin.store,
    pin.pack,
    decisionId,
  ])
    assert.match(name, /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)
  for (const hash of [
    pin.candidate,
    pin.preview,
    pin.review,
    pin.version,
    pin.inputHash,
    pin.execution,
    pin.packHash,
  ])
    assert.match(hash, /^[a-f0-9]{64}$/)
  const run = join('.codex/tasks', pin.task, 'runs', pin.run)
  const manifest = join(run, 'manifest.yaml')
  const cli =
    'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py'
  const design = 'target-ceiling-design-package',
    review = 'target-ceiling-design-review'
  const approve = 'approve_target_ceiling_design',
    apply = 'apply_target_ceiling_layout',
    final = 'review_final_ceiling_layout'
  const read = async (path: string) =>
    readFile((await safeFile(root, path)).absolute)
  const json = async (path: string): Promise<unknown> =>
    JSON.parse((await read(path)).toString())
  async function snapshot(signal?: AbortSignal) {
    signal?.throwIfAborted()
    await verifyArchive()
    const raw = await read(manifest)
    const version = digest(raw)
    const m = manifestSchema.parse(
      parse(raw.toString(), { maxAliasCount: 100 }),
    )
    const info = await inspect(root, { ...pin, version }, signal)
    assert(!info.run.block)
    assert.equal(
      m.workflow_contract.production_execution.fingerprint,
      pin.execution,
    )
    assert.equal(info.inputs[0].sha256, pin.inputHash)
    for (const f of info.run.files) await verified(root, f)
    const files = m.accepted_artifacts
    assert.equal(files[design].sha256, pin.candidate)
    const pkg = packageSchema.parse(await json(files[design].path))
    assert.equal(pkg.combined_overlay.sha256, pin.preview)
    assert.equal(digest(await read(join(run, pin.previewPath))), pin.preview)
    const candidate = candidateSchema.parse(await json(files[review].path))
    const next = info.run.stages.find((s) => s.status !== 'completed')?.id
    gate(pin, decisionId, {
      candidate,
      version,
      files,
      confirmations: m.confirmations,
      pending: next === approve,
    })
    if (next) {
      assert([approve, apply, final].includes(next))
      assert.equal(
        info.pack.agent_execution.stage_operators[next],
        'coordinator',
      )
      assert.equal(m.run.status, 'running')
    }
    return { next, version, files, pack: info.pack, pkg }
  }
  async function advance(
    project: { root: string; pin: { version: string } },
    record: CheckoutRecord,
    signal: AbortSignal,
  ) {
    assert.equal(record.role, 'project-orchestrator')
    assert.equal(project.root, root)
    assert.equal(record.project, digest(root))
    const db = new DatabaseSync(join(base, 'checkout.sqlite'))
    try {
      db.exec('BEGIN EXCLUSIVE')
      const state = await snapshot(signal)
      assert.equal(state.version, project.pin.version)
      await log({ ...record, next: state.next, version: state.version })
      if (!decision) return 'verified'
      assert.equal(decision.candidate, pin.candidate)
      assert.equal(decision.id, decisionId)
      assert.equal(decision.review, pin.review)
      assert(decision.reason?.trim())
      return await checkout(state, signal)
    } finally {
      db.close()
    }
  }
  const out = join(run, 'artifacts/target', outputName)
  const accepted = join(out, 'accepted-review.json')
  const dxf = join(out, '天花布置图.dxf'),
    preview = join(out, '天花布置图.png')
  const cad = join(out, 'cad-output.json'),
    report = join(out, 'final-review.json')
  const dxfSlot = 'final-ceiling-layout-dxf',
    pngSlot = 'final-ceiling-layout-preview',
    cadSlot = 'final-ceiling-cad-output',
    reportSlot = 'final-ceiling-layout-review'

  const stageArgs = (stage: string, skill: string) => [
    '--project-root',
    '.',
    '--run',
    run,
    '--stage',
    stage,
    '--producer-agent',
    'project-orchestrator',
    '--producer-instance',
    instance,
    '--skill',
    skill,
    '--handoff',
    'handoffs/' + instance + '/' + stage + '.yaml',
  ]
  const binding = (role: string, path: string) => ['--input', role + '=' + path]
  async function register(
    stage: string,
    skill: string,
    inputs: string[],
    outputs: string[],
    signal: AbortSignal,
  ) {
    const result = await invoke(
      cli,
      [
        'finalize-stage',
        ...stageArgs(stage, skill),
        ...inputs,
        ...outputs.flatMap((o) => ['--output', o]),
      ],
      signal,
    )
    sha.parse(result.handoff_sha256)
  }
  async function checkout(state: Snapshot, signal: AbortSignal) {
    assert(decision)
    const { release, check } = validation.parse(await verifyRelease(state))
    if ('kind' in release) {
      assert.equal(
        state.pack.production_safety.package_release_scope,
        'explicit_repair_validation_only',
      )
      assert.equal(release.fingerprint, pin.execution)
      assert.equal(release.manifest_sha256, pin.packHash)
    } else {
      assert.equal(release.status, 'pass')
      assert.equal(release.exit_code, 0)
      assert.equal(release.manifest_sha256, pin.packHash)
      assert.equal(release.compatibility.status, 'pass')
      const record = releaseRecord.parse(await json(release.receipt))
      assert.equal(record.status, 'pass')
      assert.equal(
        record.release_fingerprint.sha256,
        release.release_fingerprint,
      )
      assert.equal(record.manifest_sha256, pin.packHash)
    }

    assert.equal(check.status, 'pass')
    assert.equal(check.run_id, pin.run)
    signal?.throwIfAborted()

    if (!state.next) return verifyDelivery(state)
    await mkdir(join(root, out), { recursive: true })
    assert.equal(await realpath(join(root, out)), join(root, out))
    const pkg = state.files[design].path
    const inputs = [...binding(design, pkg), ...binding(review, accepted)]
    const args = ['--design-package', pkg, '--design-review', accepted]
    const packPath = join(root, 'domain_skill_packs', pin.pack)
    const route = (key: string, skill: string) => {
      const item = state.pack.command_registry[key]
      assert.equal(item.owner_skill, skill)
      assert.equal(
        item.implementation,
        'skills/' + skill + '/scripts/' + skill.replaceAll('-', '_') + '.py',
      )
      return join(packPath, item.implementation)
    }
    const knowledge = (key: string) =>
      resolve(packPath, state.pack.fixed_knowledge[key].path)
    if (state.next === approve) {
      const result = await invoke(
        cli,
        [
          'accept-review',
          ...stageArgs(approve, 'review-target-ceiling-design'),
          '--review-input',
          state.files[review].path,
          '--accepted-review-output',
          review + ':target-ceiling-design-review/v2=' + accepted,
          '--decision-id',
          decisionId,
          '--scope',
          pin.run + ' whole ceiling design sha256=' + pin.candidate,
          '--reason',
          decision.reason,
          ...binding(design, pkg),
        ],
        signal,
      )
      assert.equal(result.review_candidate_sha256, pin.review)
      state = await snapshot(signal)
      assert.equal(state.next, apply)
    }
    assert.equal(state.files[review].path, accepted)
    if (state.next === apply) {
      const skill = 'apply-target-ceiling-layout'
      const source = state.files['target-design-normalized-dxf']
      assert.equal(source.sha256, state.pkg.base_dxf.sha256)
      // Once claimed, an ambiguous process exit can only be reconciled manually.
      const claim = join(root, out, 'application.request.json')
      let request = claim
      if (existsSync(claim) && reviewRecovery) {
        const alternative = await reviewRecovery({
          state,
          release,
          out,
          cad,
          dxf,
          preview,
          report,
        })
        assert.match(alternative, /^[a-zA-Z0-9_-]+[.a-zA-Z0-9_-]*[.]json$/)
        request = join(root, out, alternative)
      }
      signal?.throwIfAborted()
      await claimOnce(request, {
        version: state.version,
        candidate: pin.candidate,
        decisionId,
      })
      const result = await invoke(
        route('target_ceiling_application', skill),
        [
          ...args,
          '--base-dxf',
          source.path,
          '--drawing-style',
          knowledge('ceiling_drawing_style'),
          '--dxf-output',
          dxf,
          '--preview-output',
          preview,
          '--cad-output',
          cad,
        ],
        signal,
      )
      assert.equal(result.status, 'completed')
      const receipt = cadSchema.parse(await json(cad))
      assert.equal(receipt.source_bindings.design_package.sha256, pin.candidate)
      assert.equal(
        receipt.source_bindings.design_review.sha256,
        state.files[review].sha256,
      )
      assert.equal(
        receipt.summary.fixture_count,
        state.pkg.summary.fixture_count,
      )
      for (const [key, path] of Object.entries({ dxf, preview }))
        assert.equal(digest(await read(path)), receipt.outputs[key].sha256)
      assert.equal((await snapshot(signal)).version, state.version)
      await register(
        apply,
        skill,
        [...inputs, ...binding('target-design-normalized-dxf', source.path)],
        [
          dxfSlot + ':application/dxf=' + dxf,
          pngSlot + ':image/png=' + preview,
          cadSlot + ':target-ceiling-cad-output/v1=' + cad,
        ],
        signal,
      )
      state = await snapshot(signal)
      assert.equal(state.next, final)
    }
    if (state.next === final) {
      const skill = 'review-final-ceiling-layout'
      const context = state.files['ceiling-design-context'].path
      for (const [key, path] of [
        [dxfSlot, dxf],
        [pngSlot, preview],
        [cadSlot, cad],
      ])
        assert.equal(state.files[key].path, path)
      const result = await invoke(
        route('final_ceiling_review', skill),
        [
          ...args,
          '--context',
          context,
          '--catalog',
          knowledge('element_catalog'),
          '--cad-output',
          cad,
          '--dxf',
          dxf,
          '--preview',
          preview,
          '--output',
          report,
        ],
        signal,
      )
      assert.equal(result.status, 'pass')
      const checked = reportSchema.parse(await json(report))
      assert.equal(checked.summary.blocking_finding_count, 0)
      assert(Object.values(checked.checks).every((v) => v === true))
      assert.equal((await snapshot(signal)).version, state.version)
      await register(
        final,
        skill,
        [
          ...inputs,
          ...binding(cadSlot, cad),
          ...binding(dxfSlot, dxf),
          ...binding(pngSlot, preview),
          ...binding('ceiling-design-context', context),
        ],
        [reportSlot + ':final-ceiling-layout-review/v1=' + report],
        signal,
      )
      state = await snapshot(signal)
    }
    assert(!state.next)
    const consistency = await invoke(
      cli,
      ['inspect-run-consistency', '--run', run],
      signal,
    )
    assert.equal(consistency.status, 'pass')
    assert.equal(consistency.run_status, 'completed')
    await writeFile(
      join(base, 'consistency.after.json'),
      JSON.stringify(consistency, null, 2),
      { flag: 'wx' },
    )
    return verifyDelivery(state)
  }
  async function verifyDelivery(state: Snapshot) {
    assert(!state.next)
    const index = deliveryIndex.parse(
      parse(
        (
          await read('.codex/stores/' + pin.store + '/deliverables/index.yaml')
        ).toString(),
      ),
    )
    const ref = index.drawings[pin.drawing]
    assert.equal(await deliveryReceipt(root, pin), ref.sha256)
    const bytes = await read(ref.path)
    assert.equal(digest(bytes), ref.sha256)
    const receipt = deliverySchema.parse(parse(bytes.toString()))
    assert.equal(receipt.run_id, pin.run)
    assert.equal(receipt.task_id, pin.task)
    const raw = await read(manifest)
    assert.equal(digest(raw), state.version)
    const doc = manifestSchema.parse(parse(raw.toString()))
    assert.equal(doc.run.status, 'completed')
    assert.equal(
      receipt.handoff_sha256,
      doc.stages.find((s) => s.id === apply)?.handoff_sha256,
    )
    for (const key of [dxfSlot, pngSlot, cadSlot, reportSlot]) {
      const f = receipt.files[key]
      assert.equal(f.sha256, state.files[key].sha256)
      assert.equal(digest(await read(f.path)), f.sha256)
    }
    await log({
      status: 'completed',
      version: state.version,
      receipt: ref.sha256,
    })
    return 'completed'
  }

  return { snapshot, advance, verifyDelivery }
}

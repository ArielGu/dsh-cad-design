import { z } from 'zod'
import type { DrawingPin } from '../types/drawing.ts'
import type { WorkflowOptions } from './ceiling.ts'
import { proofSchema, releaseRecord } from './receipts.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  mkdir,
  realpath,
  appendFile,
  readFile,
  writeFile,
} from 'node:fs/promises'
import { approvalArtifacts, deliveryReceipt } from '../project/artifacts.ts'
import { digest, safeFile } from '@dsh/server'
import { uv, pythonEntry } from '../executor/process.ts'
import { preflight } from '../executor/index.ts'
import { ceilingWorkflow, claimOnce } from './ceiling.ts'

const approval = 'approve_target_ceiling_design'
export async function prepareDelivery(
  {
    source: root,
    pin,
    options = {},
  }: {
    source: string
    pin: DrawingPin
    options?: { assetRoot?: string; environment?: string }
  },
  signal: AbortSignal,
) {
  const run = join('.codex/tasks', pin.task, 'runs', pin.run)
  const bytes = async (path: string) =>
    readFile((await safeFile(root, path)).absolute)
  const first = await preflight(root, pin, signal)
  assert.equal(
    first.run.stages.find((s) => s.status !== 'completed')?.id,
    approval,
  )
  assert(!first.run.block)
  const {
    preview,
    count,
    binding: artifacts,
  } = await approvalArtifacts(root, pin)
  const binding = {
    ...pin,
    ...artifacts,
    inputHash: first.inputs[0].sha256,
  }
  const id = 'user-' + randomUUID()
  const base = join(
    root,
    '.codex',
    'drawing-requests',
    digest(JSON.stringify([pin.task, pin.run, pin.version])),
  )
  const outputName = 'issued-' + binding.candidate.slice(0, 16)
  let version = pin.version
  const log = async (row: Record<string, unknown>) =>
    appendFile(
      join(base, 'audit.jsonl'),
      JSON.stringify({ time: new Date(), ...row }) + '\n',
      { mode: 0o600 },
    )
  const cli =
    'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py'
  async function invoke(script: string, args: string[], signal: AbortSignal) {
    const result = await uv(
      root,
      [
        'run',
        '--no-sync',
        'python',
        pythonEntry('production.py'),
        run,
        version,
        options.assetRoot || '',
        script,
        ...args,
      ],
      { signal, timeout: 480000, projectEnvironment: options.environment },
    )
    if (result.code !== 0) {
      if (script !== 'verify' && args[0] !== 'inspect-run-consistency')
        await log({ script, code: result.code, error: result.stderr })
      throw Error('项目校验或绘图命令未通过')
    }
    return z.record(z.string(), z.unknown()).parse(JSON.parse(result.stdout))
  }
  const proof = proofSchema.parse(await invoke('verify', [], signal))
  async function verifyRelease(checkSignal: AbortSignal) {
    if ('kind' in proof) {
      assert.equal(proof.fingerprint, binding.execution)
      assert.equal(proof.manifest_sha256, pin.packHash)
      const check = await invoke(
        cli,
        ['inspect-run-consistency', '--run', run],
        checkSignal,
      )
      assert.equal(check.issue_count, 0)
      return { check, release: proof }
    }
    const record = await bytes(proof.path)
    assert.equal(digest(record), proof.sha256)
    const release = releaseRecord.parse(JSON.parse(record.toString()))
    assert.equal(release.release_fingerprint.sha256, proof.fingerprint)
    const check = await invoke(
      cli,
      ['inspect-run-consistency', '--run', run],
      checkSignal,
    )
    assert.equal(check.issue_count, 0)
    return {
      check,
      release: {
        ...release,
        receipt: proof.path,
        release_fingerprint: proof.fingerprint,
      },
    }
  }
  await verifyRelease(signal)
  const params: WorkflowOptions = {
    base,
    root,
    pin: binding,
    decisionId: id,
    instance: 'drawing-coordinator',
    outputName,
    log,
    invoke,
    verifyRelease: () => verifyRelease(signal),
    verifyArchive: async () => {
      if ('kind' in proof) {
        assert.equal(proof.fingerprint, binding.execution)
        assert.equal(proof.manifest_sha256, pin.packHash)
      } else assert.equal(digest(await bytes(proof.path)), proof.sha256)
    },
    inspect: async (root, current, signal) => {
      const result = await preflight(root, current, signal)
      version = current.version
      return result
    },
  }
  const workflow = ceilingWorkflow(params)
  const snapshot = await workflow.snapshot(signal)
  assert.equal(snapshot.next, approval)
  const summary = {
    version: pin.version,
    candidate: binding.candidate,
    review: binding.review,
    preview: binding.preview,
    count,
    run: pin.run,
    store: pin.store,
  }
  return {
    summary,
    preview,
    async publish(
      session: string,
      callId: string,
      valid: () => boolean,
      executionSignal: AbortSignal,
    ) {
      const check = () => {
        executionSignal.throwIfAborted()
        assert(valid())
      }
      check()
      assert.equal(
        (await workflow.snapshot(executionSignal)).version,
        pin.version,
      )
      check()
      await mkdir(base, { recursive: true, mode: 0o700 })
      assert.equal(await realpath(base), base)
      const decision = {
        ...summary,
        id,
        session,
        callId,
        time: new Date(),
        reason:
          '用户在绘图工作区确认采用完整天花方案并授权应用、终审与发布，预览 SHA-256 ' +
          binding.preview,
      }
      check()
      await claimOnce(join(base, 'decision.json'), decision)
      const approved = ceilingWorkflow({
        ...params,
        decision,
        verifyRelease: async () => {
          check()
          const result = await verifyRelease(executionSignal)
          check()
          return result
        },
        invoke: async (script, args, signal) => {
          check()
          const result = await invoke(script, args, signal)
          await log({
            script,
            action: args[0],
            status: result.status,
            handoff: result.handoff_sha256,
          })
          return result
        },
      })
      const status = await approved.advance(
        { root, pin },
        {
          role: 'project-orchestrator',
          project: digest(root),
          session,
          callId,
        },
        executionSignal,
      )
      assert.equal(status, 'completed')
      const end = await approved.snapshot(executionSignal)
      assert(!end.next)
      const receipt = await deliveryReceipt(root, pin)
      const result = {
        status: 'completed' as const,
        version: end.version,
        receipt,
        dxf: end.files['final-ceiling-layout-dxf'].sha256,
        preview: end.files['final-ceiling-layout-preview'].sha256,
      }
      await writeFile(join(base, 'completed.json'), JSON.stringify(result), {
        flag: 'wx',
        mode: 0o600,
      })
      return result
    },
  }
}

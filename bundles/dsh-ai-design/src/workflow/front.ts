import type { SessionEntry } from '../runtime/host.ts'
import { sha } from './receipts.ts'
import { z } from 'zod'
import { analyze } from './vision.ts'
import { join } from 'node:path'
import { uv, pythonEntry } from '../executor/process.ts'
import { readPinnedRun } from '@dsh/server'
import assert from 'node:assert/strict'
import { appendFile } from 'node:fs/promises'

export type StageLog = (
  row: Record<string, unknown> & { checkpoint?: string; elapsed_ms?: number },
) => Promise<void>

export const stages = [
  'prepare_target_ceiling',
  'analyze_target_ceiling',
  'design_target_ceiling',
  'review_target_ceiling_design',
]
export async function advance(
  entry: SessionEntry,
  {
    args,
    name,
    signal,
    valid,
    session,
    callId,
  }: {
    args: Record<string, unknown>
    name: string
    signal: AbortSignal
    valid: () => boolean
    session: string
    callId: string
  },
) {
  const dir = process.env.DSH_REVIEW
  assert(dir && entry.flow)
  const { source, pin } = entry
  assert(
    valid() &&
      callId &&
      args.version === pin.version &&
      !entry.busy &&
      !entry.flow.snapshot(),
  )
  assert(
    [
      'drawing_extract_cad',
      'drawing_prepare_ceiling',
      'drawing_advance_ceiling',
    ].includes(name),
  )
  const { version, ...choices } = args
  if (name !== 'drawing_prepare_ceiling')
    assert.deepEqual(Object.keys(args), ['version'])
  entry.busy = true
  try {
    const run = join('.codex/tasks', pin.task, 'runs', pin.run)
    const state = await readPinnedRun(source, pin)
    const stage = state.stages.find((s) => s.status !== 'completed')?.id
    const action = name === 'drawing_extract_cad' ? 'extract' : stage
    assert(action && stage && stages.includes(stage) && !state.block && valid())
    if (name === 'drawing_prepare_ceiling' || name === 'drawing_extract_cad')
      assert.equal(stage, stages[0])
    else assert(stages.slice(1).includes(stage))
    entry.notify?.({ stage, checkpoint: '执行中' })
    const log: StageLog = async (row) => {
      if (row.checkpoint)
        entry.notify?.({
          stage,
          checkpoint: row.checkpoint.split(' ')[0],
          elapsed: Math.floor((row.elapsed_ms ?? 0) / 1000),
        })
      return appendFile(
        join(dir, 'stages.jsonl'),
        JSON.stringify({
          session,
          callId,
          stage,
          version: pin.version,
          time: new Date(),
          ...row,
        }) + '\n',
        { mode: 0o600 },
      )
    }
    if (stage === stages[1]) {
      try {
        const response = await analyze({
          source,
          run,
          pin,
          stage,
          signal,
          valid,
          log,
        })
        signal.throwIfAborted()
        assert(valid())
        await entry.rebind(response)
        return { ...response, stage }
      } catch (error) {
        await log({
          error:
            error instanceof Error ? error.message.slice(0, 350) : '分析失败',
        })
        throw Error('视觉分析中止，检查阶段记录，禁止重复派发')
      }
    }
    assert.equal(stage, stages[0])
    const result = await uv(
      source,
      [
        'run',
        '--no-sync',
        'python',
        pythonEntry('front.py'),
        run,
        pin.version,
        action,
        JSON.stringify(choices),
      ],
      { signal, timeout: 600000 },
    )
    if (result.code !== 0) {
      await log({ error: result.stderr })
      throw Error(
        '绘图阶段未通过，请核对项目检查点和本地 stages.jsonl，禁止自动重试',
      )
    }
    const response = z
      .object({
        stage: z.literal(stage),
        version: sha,
        layers: z.json().optional(),
      })
      .parse(JSON.parse(result.stdout))
    await log({ response })
    assert(valid() && /^[a-f0-9]{64}$/.test(response.version))
    const after = await readPinnedRun(source, {
      ...pin,
      version: response.version,
    })
    if (action !== 'extract')
      assert.equal(
        after.stages.find((s) => s.id === stage)?.status,
        'completed',
      )
    signal.throwIfAborted()
    assert(valid())
    await entry.rebind(response)
    return {
      version: response.version,
      stage,
      status: action === 'extract' ? 'ready' : 'completed',
      ...(response.layers ? { layers: JSON.stringify(response.layers) } : {}),
    }
  } finally {
    entry.busy = false
    entry.notify?.(null)
  }
}

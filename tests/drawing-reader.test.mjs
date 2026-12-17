import { describe, it, expect, vi } from 'vitest'
import { drawingReader } from '../bundles/dsh-ai-design/src/tools/reader.ts'

function fixture() {
  const run = {
    task: 'task',
    store: 'store',
    id: 'run',
    packVersion: '1',
    version: 'hash',
    block: { stage: 'design', code: 'blocked' },
    stages: [{ id: 'design', status: 'pending' }],
    files: [],
  }
  const service = { refresh: vi.fn(), snapshot: () => ({ run }) }
  let bound = true
  const controller = new AbortController()
  const inspect = vi.fn(async () => ({
    audit: {
      retry_safe: false,
      retry_ready: false,
      repair_validation_kind: 'stage_validator',
      repair_validation_confirmed: false,
    },
    execution: 'digest',
    findings: [],
    run: structuredClone(run),
  }))
  const read = drawingReader(
    (s) => (bound && s === 'owner' ? service : undefined),
    inspect,
  )
  const query = (session = 'owner', args = {}) =>
    read(session, 'drawing_get_run', args, controller.signal)
  const recovery = (version = 'hash') =>
    read(
      'owner',
      'drawing_inspect_recovery',
      { stage: 'design', version },
      controller.signal,
    )
  return {
    read,
    query,
    recovery,
    controller,
    service,
    inspect,
    run,
    disconnect: () => {
      bound = false
    },
  }
}

describe('drawing agent read-only access', () => {
  it('limits the model to summaries from the owning session', async () => {
    const { query, recovery } = fixture()
    await expect(query()).resolves.toMatchObject({
      stage: 'design',
      position: 1,
      status: 'pending',
    })
    await expect(recovery()).resolves.toMatchObject({
      retry_ready: false,
      receipt: 'digest',
    })
    await expect(query('foreign')).rejects.toThrow(/绑定/)
    await expect(query('owner', { project: 'other' })).rejects.toThrow()
  })
  it('refuses writes, stale versions and damaged artifacts before running the auditor', async () => {
    const { read, controller, run, recovery, inspect } = fixture()
    await expect(
      read('owner', 'drawing_apply', {}, controller.signal),
    ).rejects.toThrow()
    await expect(recovery('old')).rejects.toThrow(/过期/)
    run.files.push({ issue: 'changed' })
    await expect(recovery()).rejects.toThrow(/失效/)
    expect(inspect).not.toHaveBeenCalled()
  })
  it('drops results on cancellation or loss of the original binding', async () => {
    for (const cancel of [true, false]) {
      const { recovery, service, controller, disconnect } = fixture()
      service.refresh
        .mockImplementationOnce(() => {})
        .mockImplementationOnce(() =>
          cancel ? controller.abort() : disconnect(),
        )
      await expect(recovery()).rejects.toThrow()
    }
  })
  it('rejects mismatched evidence and hides audit failures', async () => {
    const { recovery, inspect } = fixture()
    const evidence = await inspect()
    evidence.run.store = 'other'
    inspect.mockResolvedValueOnce(evidence)
    await expect(recovery()).rejects.toThrow(/不匹配/)
    inspect.mockRejectedValueOnce(Error('sensitive/local/path'))
    await expect(recovery()).rejects.toThrow(/^恢复证据不足，重试条件未知$/)
  })
})

it('reads a finished Run without requesting recovery or fabricating a block', async () => {
  const { run, query, recovery, inspect } = fixture()
  delete run.block
  run.stages.push({ id: 'publish', status: 'pending' })
  run.stages[0].status = 'completed'
  await expect(query()).resolves.toMatchObject({
    stage: 'publish',
    status: 'pending',
    block: '',
  })
  run.stages[1].status = 'completed'
  await expect(query()).resolves.toMatchObject({
    stage: 'publish',
    status: 'completed',
    position: 2,
    block: '',
  })
  await expect(recovery()).rejects.toThrow(/没有阻塞/)
  expect(inspect).not.toHaveBeenCalled()
})

import type { RunReader } from '../types/drawing.ts'
import type { InspectRecovery } from '../types/workflow.ts'
// Resolve the owning session afresh at both sides of every asynchronous check.
export function drawingReader(
  resolve: (session: string) => RunReader | undefined,
  inspect: InspectRecovery,
): (
  session: string,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<unknown> {
  return async (session, name, args, signal) => {
    const service = session && resolve(session)
    if (!service) throw Error('请在当前会话打开绘图工作区并绑定审阅码')
    const recovery = name === 'drawing_inspect_recovery'
    if (
      (!recovery && name !== 'drawing_get_run') ||
      Object.keys(args).some(
        (k) => !recovery || !['stage', 'version'].includes(k),
      )
    )
      throw Error('不支持此操作或指定其他项目')
    const read = async () => {
      signal.throwIfAborted()
      await service.refresh()
      signal.throwIfAborted()
      const { run } = service.snapshot()
      if (
        resolve(session) !== service ||
        !run ||
        run.issue ||
        run.stages.some((s) => s.issue) ||
        run.files.some((f) => f.issue)
      )
        throw Error('当前绑定或证据已失效，请重新核验')
      return run
    }
    const run = await read()
    if (!run.block && recovery) throw Error('当前任务没有阻塞阶段')
    const stage =
      run.block?.stage ??
      run.stages.find((s) => s.status !== 'completed')?.id ??
      run.stages.at(-1)?.id
    const index = run.stages.findIndex((s) => s.id === stage)
    if (!stage || index < 0) throw Error('缺少阶段证据')
    const summary = {
      store: run.store,
      run: run.id,
      packVersion: run.packVersion,
      version: run.version,
      stage,
      position: index + 1,
      status: run.stages[index].status,
      block: run.block?.code ?? '',
    }
    if (!recovery) return summary
    if (args.stage !== stage || args.version !== run.version)
      throw Error('阶段或版本已过期')
    let evidence
    try {
      evidence = await inspect(signal, session)
    } catch {
      signal.throwIfAborted()
      throw Error('恢复证据不足，重试条件未知')
    }
    const { audit, execution, run: source } = evidence
    const latest = await read()
    for (const current of [source, latest]) {
      if (
        current.id !== run.id ||
        current.task !== run.task ||
        current.store !== run.store ||
        current.version !== run.version ||
        current.packVersion !== run.packVersion ||
        current.block?.stage !== stage ||
        current.block?.code !== summary.block
      )
        throw Error('恢复证据与当前项目不匹配')
    }
    return {
      ...summary,
      receipt: execution,
      findings: evidence.findings,
      retry_safe: audit.retry_safe,
      retry_ready: audit.retry_ready,
      repair_validation_kind: audit.repair_validation_kind,
      repair_validation_confirmed: audit.repair_validation_confirmed,
    }
  }
}

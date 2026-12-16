import { WorkflowService } from '@dsh/server'
import type { Action } from '@dsh/shared/contracts/client'
import type { Snapshot } from '@dsh/shared/types/workspace'
import { CodexRuntime } from '../runtime/codex.ts'
import { RuntimeRegistry } from '../runtime/registry.ts'
import { engineOf } from '@dsh/shared/types/workspace'
import { HarnessRuntime, type HarnessOptions } from '../runtime/harness.ts'
import type { Result } from '../runtime/types.ts'

export class Workspace {
  readonly cwd: string
  private registry = new RuntimeRegistry()
  private catalog: WorkflowService
  private revision = 0
  private listeners = new Set<(s: Snapshot) => void>()
  private timer?: NodeJS.Timeout
  constructor(
    cwd: string,
    runtime: { command?: string; args?: string[]; indexDir?: string } = {},
    analysis?: HarnessOptions,
  ) {
    this.cwd = cwd
    this.catalog = new WorkflowService(cwd, () => this.changed())
    this.registry.register(new CodexRuntime(cwd, () => this.changed(), runtime))
    if (analysis)
      this.registry.register(new HarnessRuntime(analysis, () => this.changed()))
  }
  get state(): Snapshot {
    const primary = this.registry.get('codex').state
    const extra = this.registry.optional('harness')?.state
    return {
      ...primary,
      catalog: this.catalog.snapshot,
      revision: this.revision,
      analysis: extra?.analysis,
      chats: [...primary.chats, ...(extra?.chats ?? [])],
      pending: [...primary.pending, ...(extra?.pending ?? [])],
    }
  }
  subscribe(fn: (s: Snapshot) => void) {
    this.listeners.add(fn)
    fn(this.state)
    return () => this.listeners.delete(fn)
  }
  private changed() {
    if (!this.timer)
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.revision++
        for (const fn of this.listeners) fn(this.state)
      }, 45)
  }

  async start() {
    this.catalog.start()
    await Promise.all([
      this.registry.get('codex').start(),
      this.registry.optional('harness')?.start(),
    ])
  }
  file(id: string) {
    return this.catalog.file(id)
  }
  async stop() {
    await this.catalog.close()
    await this.registry.stop()
    clearTimeout(this.timer)
  }

  async execute(a: Action): Promise<Result> {
    if (a.type === 'refresh') {
      await this.catalog.refresh()
      return {}
    }
    const owner = 'id' in a && a.id ? engineOf(a.id) : undefined
    const engine =
      a.type === 'send' ? (a.engine ?? owner ?? 'codex') : (owner ?? 'codex')
    if (owner && owner !== engine) throw Error('不能切换已有会话的引擎')
    const runtime = this.registry.get(engine)
    if (a.type === 'send' && engine === 'harness') {
      if (a.run) throw Error('分析会话不能关联正式运行')
      if (a.material) {
        const summary = await this.catalog.summary(a.material)
        return runtime.execute({
          ...a,
          context: a.text + '\n所选阶段摘要\n' + JSON.stringify(summary),
        })
      }
    }
    if (a.type === 'send' && a.material) throw Error('仅分析会话支持材料摘要')
    if (a.type === 'send' && a.run) {
      const selected = await this.catalog.selectedRun(a.run)
      const context = [
        '[DSH 绘图上下文]',
        'Task: ' + selected.task,
        'Store: ' + selected.store,
        'Run: ' + selected.id,
        'Manifest SHA256: ' + selected.version,
        '请先核对该 Run 的最新状态，按项目编排和审核约定处理。',
        '',
        a.text,
      ].join('\n')

      return runtime.execute({ ...a, context })
    }
    return runtime.execute(a)
  }
}

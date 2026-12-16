import type { Runtime } from './types.ts'
import type { Engine } from '@dsh/shared/types/workspace'

// One registry per project. Codex keeps its original IDs for old bookmarks.
export class RuntimeRegistry {
  private instances = new Map<Engine, Runtime>()
  register(runtime: Runtime) {
    if (this.instances.has(runtime.engine)) throw Error('引擎已注册')
    this.instances.set(runtime.engine, runtime)
  }
  optional(engine: Engine) {
    return this.instances.get(engine)
  }
  get(engine: Engine) {
    const runtime = this.instances.get(engine)
    if (!runtime) throw Error('该项目未启用此引擎')
    return runtime
  }
  async stop() {
    await Promise.all([...this.instances.values()].map((r) => r.stop()))
  }
}

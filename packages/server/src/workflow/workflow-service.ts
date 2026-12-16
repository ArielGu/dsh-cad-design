import type { Catalog, Run } from '@dsh/shared/types/workflow'
import { verified } from '../artifacts/files.ts'
import { ManifestWatcher } from './manifest-watcher.ts'

type RunRef = Pick<Run, 'key' | 'version'>

export class WorkflowService {
  private readonly root: string
  private readonly watcher: ManifestWatcher
  private current?: Catalog

  constructor(root: string, publish: (catalog: Catalog) => void) {
    this.root = root
    this.watcher = new ManifestWatcher(root, (catalog) => {
      this.current = catalog
      publish(catalog)
    })
  }

  get snapshot() {
    return this.current
  }

  start() {
    this.watcher.start()
  }

  refresh() {
    return this.watcher.refresh()
  }

  close() {
    return this.watcher.close()
  }

  async file(id: string) {
    const file = this.current?.runs
      .flatMap((run) => run.files)
      .find((f) => f.id === id)
    if (!file) throw Error('成果已更新或不在清单内')
    return { file, data: await verified(this.root, file) }
  }

  private async resolve(ref: RunRef, message: string) {
    await this.refresh()
    const run = this.current?.runs.find((r) => r.key === ref.key)
    if (!run || run.issue || run.version !== ref.version) throw Error(message)
    return run
  }

  async selectedRun(ref: RunRef) {
    return this.resolve(ref, '任务清单已变化，请核对当前版本后再发送')
  }

  // Analysis receives only the selected status summary, never paths or Run IDs.
  async summary(ref: RunRef) {
    const run = await this.resolve(ref, '材料版本已变化')
    return {
      drawing: run.drawing,
      stages: run.stages.map(({ id, status }) => ({ id, status })),
      block: run.block,
    }
  }
}

import { watch } from 'chokidar'
import { relative, join, sep } from 'node:path'
import { readCatalog } from './manifest-reader.ts'
import type { Catalog } from '@dsh/shared/types/workflow'

export class ManifestWatcher {
  private root: string
  private publish: (c: Catalog) => void
  private timer?: NodeJS.Timeout
  private watcher?: ReturnType<typeof watch>
  private queue = Promise.resolve()
  constructor(root: string, publish: (c: Catalog) => void) {
    this.root = root
    this.publish = publish
  }
  start() {
    if (this.watcher) return
    const base = join(this.root, '.codex', 'tasks')
    const schedule = () => {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.refresh(), 240)
    }
    this.watcher = watch(base, {
      ignoreInitial: true,
      followSymlinks: false,
      depth: 6,
      ignored: (path) => {
        const parts = relative(base, path).split(sep)
        if (parts.length <= 1) return false
        if (parts.length === 2) return !['task.yaml', 'runs'].includes(parts[1])
        if (parts.length === 3) return false
        if (parts.length === 4)
          return !['manifest.yaml', 'handoffs'].includes(parts[3])
        return parts[3] !== 'handoffs'
      },
    })
      .on('all', schedule)
      .on('ready', schedule)
      .on('error', schedule)
    void this.refresh()
  }
  refresh() {
    this.queue = this.queue.then(async () => {
      try {
        this.publish(await readCatalog(this.root))
      } catch {
        this.publish({
          tasks: [],
          runs: [],
          warnings: ['无法读取项目任务目录'],
        })
      }
    })
    return this.queue
  }
  async close() {
    clearTimeout(this.timer)
    await this.watcher?.close()
    this.watcher = undefined
  }
}

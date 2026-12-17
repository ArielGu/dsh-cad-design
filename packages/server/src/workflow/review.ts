import { watch } from 'chokidar'
import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { digest, safeFile, verified } from '../artifacts/files.ts'
import { readPinnedRun, type RunPin } from './manifest-reader.ts'
import type { Run } from '@dsh/shared/types/workflow'

export type ReviewProject = {
  root: string
  project: string
  pin: RunPin
  metadata: Record<string, string>
}

async function checkMetadata({ root, project, metadata }: ReviewProject) {
  if ((await realpath(root)) !== root || digest(root) !== project)
    throw Error('项目根目录不匹配')
  for (const [path, hash] of Object.entries(metadata)) {
    const { absolute, size } = await safeFile(root, path)
    if (size > 16 * 1024 * 1024 || digest(await readFile(absolute)) !== hash)
      throw Error('只读快照已变化')
  }
}

export async function openReview(config: ReviewProject, changed: () => void) {
  const { root, project, pin, metadata } = config
  await checkMetadata(config)
  const run = await readPinnedRun(root, pin)
  // Identical task/run IDs and file hashes in different projects must not alias.
  run.key = digest(project + '|' + run.key)
  for (const file of run.files) file.id = digest(project + '|' + file.id)
  const paths = [
    ...Object.keys(metadata),
    ...run.files.filter((f) => !f.issue).map((f) => f.path),
  ]
  const watcher = watch(
    paths.map((path) => join(root, path)),
    { ignoreInitial: true, followSymlinks: false, depth: 0 },
  )
  let current: Run | undefined
  let revision = 0
  let queue = Promise.resolve()
  let timer: NodeJS.Timeout | undefined
  let closed = false
  function refresh() {
    queue = queue.then(async () => {
      if (closed) return
      let next: Run | undefined
      try {
        await checkMetadata(config)
        next = structuredClone(run)
        for (const file of next.files) {
          try {
            await verified(root, file)
          } catch {
            file.issue = '文件校验失败'
          }
        }
      } catch {
        next = undefined
      }
      if (
        !closed &&
        (!revision || JSON.stringify(next) !== JSON.stringify(current))
      ) {
        current = next
        revision++
        changed()
      }
    })
    return queue
  }
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(() => void refresh(), 120)
  }
  watcher.on('all', schedule).on('error', schedule).on('ready', schedule)
  await refresh()
  return {
    refresh,
    snapshot: () => ({ project, revision, run: current ?? null }),
    async file(id: string) {
      const file = current?.files.find((f) => f.id === id)
      if (!file) return
      await checkMetadata(config)
      return { file, data: await verified(root, file) }
    },
    async close() {
      closed = true
      clearTimeout(timer)
      await watcher.close()
      await queue
    },
  }
}

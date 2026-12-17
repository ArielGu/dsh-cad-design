import { openReview, readPinnedRun, type ReviewProject } from '@dsh/server'
import type { DrawingPin } from '../types/drawing.ts'
import { manifestPath } from './manifest.ts'

export function manifestMetadata(pin: DrawingPin) {
  return {
    [manifestPath(pin)]: pin.version,
    ['domain_skill_packs/' + pin.pack + '/manifest.yaml']: pin.packHash,
  }
}

// Keep the binding stable even when the owning session advances to a new version.
export async function openRepository(
  config: ReviewProject,
  changed: () => void,
) {
  const pin = { ...config.pin }
  const { root, project } = config
  const service = await openReview(
    {
      root,
      project,
      pin,
      metadata: { ...config.metadata, ...manifestMetadata(pin) },
    },
    changed,
  )
  let closed = false
  return {
    ...service,
    async file(id: string) {
      const { revision, run } = service.snapshot()
      if (
        closed ||
        !run ||
        run.version !== pin.version ||
        run.id !== pin.run ||
        run.task !== pin.task ||
        run.store !== pin.store
      )
        return
      const file = run.files.find((item) => item.id === id)
      if (!file || file.issue) return
      const result = await service.file(id)
      if (!result) return
      // The index and handoffs can change independently of the watched manifest.
      const latest = await readPinnedRun(root, pin)
      if (
        closed ||
        revision !== service.snapshot().revision ||
        !latest.files.some(
          (item) =>
            !item.issue &&
            item.slot === file.slot &&
            item.path === file.path &&
            item.sha256 === file.sha256,
        )
      )
        return
      return result
    },
    async close() {
      closed = true
      await service.close()
    },
  }
}

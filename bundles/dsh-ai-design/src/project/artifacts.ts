import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { digest, readPinnedRun, safeFile, verified } from '@dsh/server'
import type { DrawingPin } from '../types/drawing.ts'
import { manifestPath } from './manifest.ts'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const execution = z.object({
  workflow_contract: z.object({
    production_execution: z.object({ fingerprint: hash }),
  }),
})
const designSchema = z.object({
  combined_overlay: z.object({ sha256: hash }),
  summary: z.object({ fixture_count: z.number().int().positive() }),
})
async function bytes(root: string, path: string, limit = 16 * 1024 * 1024) {
  const file = await safeFile(root, path)
  if (file.size > limit) throw Error('成果文件超过限制')
  return readFile(file.absolute)
}

export async function approvalArtifacts(root: string, pin: DrawingPin) {
  const manifest = manifestPath(pin)
  const dir = dirname(manifest)
  const run = await readPinnedRun(root, pin)
  const artifact = (slot: string) => {
    const matches = run.files.filter((file) => file.slot === slot)
    if (
      matches.length !== 1 ||
      matches[0].issue ||
      matches[0].group !== 'output' ||
      !matches[0].stage
    )
      throw Error('未找到唯一的已交接成果')
    return matches[0]
  }
  const design = artifact('target-ceiling-design-package')
  const review = artifact('target-ceiling-design-review')
  const pkg = designSchema.parse(
    JSON.parse((await verified(root, design)).toString()),
  )
  await verified(root, review)
  const image = join(dirname(design.path), 'combined.png')
  if (!image.startsWith(dir + '/artifacts/')) throw Error('预览不属于当前 Run')
  const preview = await bytes(root, image, 256 * 1024 * 1024)
  if (
    digest(preview) !== pkg.combined_overlay.sha256 ||
    preview.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
  )
    throw Error('预览校验失败')
  const raw = await bytes(root, manifest)
  if (digest(raw) !== pin.version) throw Error('清单版本已变化')
  const contract = execution.parse(parse(raw.toString()))
  return {
    preview,
    count: pkg.summary.fixture_count,
    binding: {
      candidate: design.sha256,
      review: review.sha256,
      preview: pkg.combined_overlay.sha256,
      previewPath: relative(dir, image),
      execution: contract.workflow_contract.production_execution.fingerprint,
    },
  }
}
const indexSchema = z.object({
  store: z.string(),
  drawings: z.record(z.string(), z.object({ path: z.string(), sha256: hash })),
})
export async function deliveryReceipt(root: string, pin: DrawingPin) {
  manifestPath(pin)
  const base = join('.codex/stores', pin.store, 'deliverables')
  const index = indexSchema.parse(
    parse((await bytes(root, join(base, 'index.yaml'))).toString()),
  )
  const ref = index.drawings[pin.drawing]
  const path = join(
    base,
    pin.drawing.replaceAll('_', '-'),
    pin.task,
    pin.run,
    'receipt.yaml',
  )
  if (
    index.store !== pin.store ||
    !ref ||
    ref.path !== path ||
    digest(await bytes(root, path)) !== ref.sha256
  )
    throw Error('交付回执与当前 Run 不匹配')
  return ref.sha256
}

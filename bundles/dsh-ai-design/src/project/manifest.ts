import { readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { digest, readPinnedRun, safeFile } from '@dsh/server'
import { pinSchema, type DrawingPin } from '../types/drawing.ts'

const manifestSchema = z.object({
  task: z.object({ task_id: z.string(), store_id: z.string() }),
  run: z.object({
    run_id: z.string(),
    status: z.string(),
    drawing_type: z.string(),
    domain_skill_pack: z.string(),
    domain_skill_pack_version: z.string(),
    domain_skill_pack_manifest_sha256: z.string(),
  }),
  stages: z.array(
    z.object({ status: z.string(), handoff: z.string().nullish() }),
  ),
  inputs: z
    .array(z.object({ role: z.string().optional(), path: z.string() }))
    .default([]),
})
export function readManifest(data: Buffer) {
  if (data.length > 16 * 1024 * 1024) throw Error('清单超出限制')
  return manifestSchema.parse(parse(data.toString()))
}
export function manifestPin(
  { task, run }: z.infer<typeof manifestSchema>,
  version: string,
) {
  return pinSchema.parse({
    task: task.task_id,
    store: task.store_id,
    run: run.run_id,
    drawing: run.drawing_type,
    pack: run.domain_skill_pack,
    packVersion: run.domain_skill_pack_version,
    packHash: run.domain_skill_pack_manifest_sha256,
    version,
  })
}
export function manifestPath(pin: DrawingPin) {
  const { task, run } = pinSchema.parse(pin)
  return join('.codex/tasks', task, 'runs', run, 'manifest.yaml')
}
export async function resolveBinding(
  root: string,
  manifest: string,
  roles = root,
) {
  const source = await realpath(root)
  const { absolute, size } = await safeFile(source, manifest)
  if (size > 16 * 1024 * 1024) throw Error('清单超出限制')
  const data = await readFile(absolute)
  const pin = manifestPin(readManifest(data), digest(data))
  if (absolute !== join(source, manifestPath(pin)))
    throw Error('请选择原始 Run 清单')
  const run = await readPinnedRun(source, pin)
  if (run.files.some((file) => file.issue))
    throw Error('清单成果来源或文件无效')
  return { source, roles: await realpath(roles), pin }
}

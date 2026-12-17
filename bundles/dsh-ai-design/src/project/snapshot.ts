import type { DrawingPin } from '../types/drawing.ts'
import { manifestPath, readManifest } from './manifest.ts'
import { readFile, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { digest, readPinnedRun, safeFile, verified } from '@dsh/server'
export async function stageProject(
  target: string,
  sourceRoot: string,
  pin: DrawingPin,
) {
  const manifest = manifestPath(pin)
  const root = resolve(sourceRoot)
  if ((await realpath(root)) !== root) throw Error('隔离根目录不匹配')
  const run = await readPinnedRun(root, pin)
  async function bytes(path: string) {
    return readFile((await safeFile(root, path)).absolute)
  }
  const raw = await bytes(manifest)
  if (digest(raw) !== pin.version) throw Error('隔离清单已变化')
  const doc = readManifest(raw)
  const paths = [
    manifest,
    '.codex/tasks/' + pin.task + '/task.yaml',
    'domain_skill_packs/' + pin.pack + '/manifest.yaml',
    ...doc.stages.flatMap((stage) => {
      if (stage.status !== 'completed') return []
      if (!stage.handoff) throw Error('缺少交接文件')
      return [stage.handoff]
    }),
  ]
  const metadata: Record<string, string> = {}
  const hashes = new Map<string, string>()
  // Only clean up a staging directory created by this process.
  await mkdir(target, { mode: 0o700 })
  async function save(path: string, data: Buffer) {
    hashes.set(path, digest(data))
    const dest = join(target, path)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, data, { flag: 'wx' })
  }
  try {
    for (const path of paths) {
      const data = path === manifest ? raw : await bytes(path)
      metadata[path] = digest(data)
      await save(path, data)
    }
    for (const f of run.files) {
      const data = await verified(root, f)
      if (!hashes.has(f.path)) await save(f.path, data)
      else if (hashes.get(f.path) !== f.sha256) throw Error('成果记录冲突')
    }
    await readPinnedRun(target, pin)
  } catch (error) {
    await rm(target, { recursive: true, force: true })
    throw error
  }
  return {
    config: { root: target, project: digest(target), pin, metadata },
    run,
    async unchanged() {
      for (const [path, hash] of hashes)
        if (digest(await bytes(path)) !== hash) throw Error('隔离源文件已变化')
      return hashes.size
    },
  }
}

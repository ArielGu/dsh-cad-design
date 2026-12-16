import { readFile, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parse } from 'yaml'
import { digest, readPinnedRun, safeFile, verified } from '@dsh/server'
import config from '../configs/projects/tanshili.json' with { type: 'json' }

const { source, ...pin } = config
export const manifest =
  '.codex/tasks/' + pin.task + '/runs/' + pin.run + '/manifest.yaml'
export async function stageProject(target) {
  const root = resolve(source)
  if ((await realpath(root)) !== root) throw Error('隔离根目录不匹配')
  const run = await readPinnedRun(root, pin)
  async function bytes(path) {
    return readFile((await safeFile(root, path)).absolute)
  }
  const raw = await bytes(manifest)
  if (digest(raw) !== pin.version) throw Error('隔离清单已变化')
  const doc = parse(raw.toString())
  const paths = [
    manifest,
    '.codex/tasks/' + pin.task + '/task.yaml',
    'domain_skill_packs/' + pin.pack + '/manifest.yaml',
    ...doc.stages.filter((s) => s.status === 'completed').map((s) => s.handoff),
  ]
  const metadata = {}
  const hashes = new Map()
  // Only clean up a staging directory created by this process.
  await mkdir(target, { mode: 0o700 })
  async function save(path, data) {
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

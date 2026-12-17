// Create a local deployment config from a user-selected manifest. Never edit the Run.
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { resolveBinding } from '../bundles/dsh-ai-design/src/project/manifest.ts'
import { runtime } from './start.mjs'

export async function bindProject(
  root,
  manifest,
  roles = root,
  file = process.env.DSH_PROJECT_CONFIG || join(runtime, 'project.json'),
) {
  if (!root || !manifest)
    throw Error(
      '用法 pnpm project:bind <项目根目录> <相对清单路径> [角色项目目录]',
    )
  const config = await resolveBinding(root, manifest, roles)
  await mkdir(dirname(resolve(file)), { recursive: true, mode: 0o700 })
  await writeFile(file, JSON.stringify(config, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  })
  return config
}
if (import.meta.main) {
  const [root, manifest, roles] = process.argv.slice(2)
  const { pin } = await bindProject(root, manifest, roles)
  console.log('已绑定', pin.task, pin.run, pin.version)
}

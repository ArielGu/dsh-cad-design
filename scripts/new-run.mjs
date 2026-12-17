import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { planCeiling } from '../bundles/dsh-ai-design/src/project/intake.ts'
import { lockEntry } from '@dsh/server'

const [root, task, store, asset] = process.argv.slice(2)
if (!asset || !process.env.DSH_PROJECT_CONFIG)
  throw Error(
    '请指定新配置 DSH_PROJECT_CONFIG，再传入项目目录、任务、门店、平面 DXF 文件名',
  )
const file = resolve(process.env.DSH_PROJECT_CONFIG)
await mkdir(dirname(file), { recursive: true, mode: 0o700 })
const unlock = lockEntry('review')
try {
  if (
    await realpath(file).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  )
    throw Error('已存在项目绑定')
  const config = await planCeiling(root, task, store, asset)
  await writeFile(file, JSON.stringify(config, null, 2), {
    flag: 'wx',
    mode: 0o600,
  })
  console.log('已绑定', config.pin.run, config.pin.version)
} finally {
  unlock()
}

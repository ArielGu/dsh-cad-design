import { mkdir, copyFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { lockEntry } from '@dsh/server'
import { runtime } from './start.mjs'
import { join } from 'node:path'
const release = lockEntry('review')
try {
  await mkdir(runtime, { recursive: true, mode: 0o700 })
  for (const file of ['package.json', 'package-lock.json'])
    await copyFile(join('deployment', file), join(runtime, file))
  execFileSync(
    'npm',
    ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'],
    { cwd: runtime, stdio: 'inherit' },
  )
} finally {
  release()
}

import { test, expect } from 'vitest'
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { policy } from '@dsh/legacy-web/main/runtime/sdk'

test.runIf(process.platform === 'darwin')(
  'worker can write only its isolated copy and cannot read project data',
  () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-sandbox-')))
    const root = join(dir, 'work'),
      outside = join(dir, 'manifest.yaml')
    try {
      mkdirSync(root)
      writeFileSync(outside, 'original')
      const result = spawnSync(
        '/usr/bin/sandbox-exec',
        [
          '-p',
          policy(root, join(dir, 'modules')),
          process.execPath,
          '-e',
          `
   const fs=require('node:fs')
   fs.writeFileSync('scratch','ok')
   for(const op of [()=>fs.readFileSync('../manifest.yaml'),()=>fs.writeFileSync('../manifest.yaml','changed')]){
    try{op();process.exit(2)}catch(e){if(!['EACCES','EPERM'].includes(e.code))throw e}
   }`,
        ],
        { cwd: root, env: { HOME: root, TMPDIR: root }, encoding: 'utf8' },
      )
      expect(result.status, result.stderr + ' ' + result.signal).toBe(0)
      expect(readFileSync(outside, 'utf8')).toBe('original')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

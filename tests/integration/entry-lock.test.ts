import { test, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { lockEntry } from '@dsh/server'

test('review and legacy hosts exclude one another and recover after exit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-lock-'))
  const attempt = (entry = 'review') =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {lockEntry} from './packages/server/src/projects/entry-lock.ts'; lockEntry(process.argv[2], process.argv[1])",
        dir,
        entry,
      ],
      { encoding: 'utf8' },
    )
  try {
    const release = lockEntry('legacy', dir)
    try {
      expect(attempt('legacy').status).toBe(0)
      const busy = attempt()
      expect(busy.status).not.toBe(0)
      expect(busy.stderr).toContain('绘图工作台已运行')
    } finally {
      release()
    }
    expect(attempt().status).toBe(0)
    const stopReview = lockEntry('review', dir)
    try {
      expect(attempt('legacy').stderr).toContain('绘图工作台已运行')
      expect(attempt().stderr).toContain('绘图工作台已运行')
    } finally {
      stopReview()
    }
    expect(attempt('legacy').status).toBe(0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 20000)

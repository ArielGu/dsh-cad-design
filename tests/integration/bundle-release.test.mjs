import { test, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { digest } from '@dsh/server'
import current from '../../releases/current.json' with { type: 'json' }
import fixture from '../acceptance/ceiling-layout/project.json' with { type: 'json' }
import baseline from '../../configs/projects/tanshili.json' with { type: 'json' }

test('the pinned application ships its workflow without project or migration fixtures', async () => {
  const bytes = await readFile('releases/' + current.file)
  expect(digest(bytes)).toBe(current.sha256)
  const tar = (flags) =>
    execFileSync('tar', [flags, '-'], {
      input: bytes,
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
    })
  const files = tar('-tzf').split('\n')
  for (const entry of ['workflow', 'launch', 'executor', 'index', 'main-model'])
    expect(files).toContain('package/' + entry + '.mjs')
  expect(files).toContain('package/production.py')
  const content = tar('-xzOf')
  expect(content).toContain('drawing_publish_approved')
  expect(content).toContain('drawing-codex')
  expect(content).toContain('deepseek-official')
  for (const value of [
    fixture.store,
    fixture.task,
    fixture.run,
    fixture.candidate,
    fixture.version,
    baseline.version,
    baseline.receiptHash,
    '探十里',
    'store-drawing-agent-project',
    'scripts/h9',
    'scripts/h10',
    'tests/acceptance',
    'H9_DECISION',
    'h8-test',
    'h9-coordinator',
  ]) {
    expect(content.includes(value), value).toBe(false)
  }
})

test('the standalone kit pins two distinct releases with both Python entrypoints', async () => {
  const load = async (name) =>
    JSON.parse(await readFile('deployment/' + name + '.json', 'utf8'))
  const previous = await load('previous')
  expect(await load('current')).toEqual(current)
  expect(previous.file).not.toBe(current.file)
  for (const release of [previous, current]) {
    const bytes = await readFile('releases/' + release.file)
    expect(digest(bytes)).toBe(release.sha256)
    const files = execFileSync('tar', ['-tzf', '-'], {
      input: bytes,
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
    }).split('\n')
    for (const file of [
      'front.py',
      'production.py',
      'client.js',
      'executor.mjs',
      'launch.mjs',
    ]) {
      expect(files).toContain('package/' + file)
    }
  }
})

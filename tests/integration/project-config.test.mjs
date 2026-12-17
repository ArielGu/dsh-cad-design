import { test, expect } from 'vitest'
import { join } from 'node:path'
import { appendFile, rm } from 'node:fs/promises'
import { project } from '../fixtures/drawing-project.mjs'
import { bindProject } from '../../scripts/bind-project.mjs'
import { projectConfig } from '../../scripts/start.mjs'
import { stageProject } from '../../bundles/dsh-ai-design/src/project/snapshot.ts'

test('binds a different project, refuses replacement and detects changes', async () => {
  const { root, pin } = await project()
  try {
    const file = join(root, 'private', 'project.json')
    const manifest = join(
      '.codex/tasks',
      pin.task,
      'runs',
      pin.run,
      'manifest.yaml',
    )
    const config = await bindProject(root, manifest, root, file)
    expect(config.pin).toMatchObject(pin)
    expect(await projectConfig(file)).toEqual(config)
    await expect(bindProject(root, manifest, root, file)).rejects.toMatchObject(
      { code: 'EEXIST' },
    )
    const snapshot = await stageProject(
      join(root, 'snapshot'),
      root,
      config.pin,
    )
    expect(snapshot.run.id).toBe(pin.run)
    await appendFile(join(root, manifest), '\n')
    await expect(snapshot.unchanged()).rejects.toThrow()
    await expect(
      stageProject(join(root, 'invalid'), root, config.pin),
    ).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

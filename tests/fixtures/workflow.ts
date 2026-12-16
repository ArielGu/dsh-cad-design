import { beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, realpath, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { digest } from '@dsh/server'
const base = '.codex/tasks/project',
  id = 'store--ceiling--r0001',
  dir = base + '/runs/' + id,
  drawing_type = 'ceiling_layout'
const file = {
  path: dir + '/artifacts/test.png',
  sha256: digest('ok'),
  bytes: 2,
}
export const receipt = JSON.stringify({
  stage: 'prepare',
  run_id: id,
  status: 'completed',
  outputs: [file],
})
const path = dir + '/manifest.yaml'
const make = () => ({
  task: { task_id: 'project', store_id: 'store' },
  run: { run_id: id, status: 'running', drawing_type },
  stages: [
    {
      id: 'prepare',
      status: 'completed',
      handoff: dir + '/handoffs/test.yaml',
      handoff_sha256: digest(receipt),
    },
    {
      id: 'check',
      status: 'pending',
      depends_on: ['prepare'],
      gate: { type: 'human' },
    },
  ],
  accepted_artifacts: { preview: { ...file } },
})
export let root: string
const put = (p: string, v: unknown) =>
  writeFile(join(root, p), typeof v === 'string' ? v : JSON.stringify(v))
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-')))
  await mkdir(join(root, dir, 'artifacts'), { recursive: true })
  await mkdir(join(root, dir, 'handoffs'))
  await put(base + '/task.yaml', {
    task: { task_id: 'project' },
    stores: {
      store: { runs: [{ run_id: id, status: 'created', drawing_type }] },
    },
  })
  await put(file.path, 'ok')
  await put(dir + '/handoffs/test.yaml', receipt)
  await put(path, make())
})
afterEach(() => rm(root, { recursive: true, force: true }))
export { id, dir, file, drawing_type, path, make, put }

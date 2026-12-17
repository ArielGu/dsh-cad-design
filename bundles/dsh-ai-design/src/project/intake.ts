import { z } from 'zod'
import { readManifest, manifestPin } from './manifest.ts'
import { join, relative, resolve } from 'node:path'
import { realpath, readFile } from 'node:fs/promises'
import { safeFile, digest, readPinnedRun } from '@dsh/server'

import { python } from '../executor/process.ts'
import assert from 'node:assert/strict'

// Host-selected source only. Never accept a path, CLI argument or task from the model.
export async function planCeiling(
  root: string,
  task: string,
  store: string,
  asset: string,
  signal?: AbortSignal,
) {
  const source = await realpath(root)
  for (const id of [task, store]) assert.match(id, /^[a-zA-Z0-9][\w.-]*$/)
  assert.match(asset, /^[^/\\]+\.dxf$/i)
  const base = join('.codex/tasks', task)
  const file = join(base, 'asset-store', store, asset)
  await safeFile(source, file)
  const cli =
    'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py'
  async function call(action: string, args: string[]): Promise<unknown> {
    const { code, data } = await python(
      source,
      cli,
      [action, '--project-root', '.', ...args],
      { signal, timeout: 120000 },
    )
    assert.equal(code, 0, action + ' 失败')
    return data
  }
  const prepared = z
    .object({
      run_id: z.string().regex(/^[a-zA-Z0-9_-][\w.-]*$/),
      run_path: z.string(),
    })
    .parse(
      await call('prepare', [
        '--task-id',
        task,
        '--store-id',
        store,
        '--drawing-type',
        'ceiling_layout',
        '--mode',
        'reuse',
      ]),
    )
  const run = relative(source, resolve(source, prepared.run_path))
  assert.equal(run, join(base, 'runs', prepared.run_id))
  const manifest = join(run, 'manifest.yaml')
  const read = async () => readFile((await safeFile(source, manifest)).absolute)
  await call('summarize-artifact', ['--artifact', manifest])
  const m = readManifest(await read())
  assert.equal(m.task.task_id, task)
  assert.equal(m.run.run_id, prepared.run_id)
  assert.equal(m.run.drawing_type, 'ceiling_layout')
  assert.equal(m.task.store_id, store)
  assert.equal(m.run.domain_skill_pack, 'ceiling_layout_pack')
  if (m.run.status === 'created' && !m.inputs.length && !m.stages.length) {
    await call('plan', [
      '--run',
      run,
      '--input',
      'target-floor-plan-source=' + file,
    ])
  }
  const { sha256 } = z
    .object({ sha256: z.string() })
    .parse(await call('summarize-artifact', ['--artifact', manifest]))
  const raw = await read()
  assert.equal(digest(raw), sha256)
  const doc = readManifest(raw)
  const { inputs } = doc
  assert.equal(inputs.length, 1)
  assert.equal(inputs[0].role, 'target-floor-plan-source')
  assert.equal(inputs[0].path, file, '已存在其它输入的活动 Run')
  const pin = manifestPin(doc, sha256)
  assert.equal(pin.task, task)
  assert.equal(pin.store, store)
  assert.equal(pin.run, prepared.run_id)
  assert.equal(pin.drawing, 'ceiling_layout')
  assert.equal(pin.pack, 'ceiling_layout_pack')
  const bound = await readPinnedRun(source, pin)
  assert(!bound.files.some((f) => f.issue))
  return { source, pin }
}

export {resolveBinding} from './manifest.ts'

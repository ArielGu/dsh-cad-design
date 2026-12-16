import { test, expect, vi } from 'vitest'
import { mkdir, readFile, rm, symlink, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  root,
  id,
  dir,
  file,
  drawing_type,
  receipt,
  path,
  make,
  put,
} from '../fixtures/workflow'
import {
  digest,
  openReview,
  readPinnedRun,
  readCatalog,
  ManifestWatcher,
  verified,
  WorkflowService,
} from '@dsh/server'
import { focusStage, matchRun, type Catalog } from '@dsh/shared/types/workflow'

test('uses the manifest rather than stale task status and groups verified handoffs', async () => {
  const { runs } = await readCatalog(root)
  const run = runs[0]
  expect(run.status).toBe('running')
  expect(focusStage(run)?.human).toBe(true)
  expect(run.files[0].stage).toBe('prepare')
  expect(matchRun(runs, [dir])).toBe(run)
  expect(matchRun(runs, [id + '2'])).toBeUndefined()
  expect(matchRun([...runs, { ...run, task: 'other' }], [id])).toBeUndefined()
  await put(dir + '/handoffs/test.yaml', receipt + ' ')
  expect((await readCatalog(root)).runs[0].stages[0].issue).toBeTruthy()
})
test('rejects hash changes, symlinks, paths outside the run and inconsistent run IDs', async () => {
  const [f] = (await readCatalog(root)).runs[0].files
  expect((await verified(root, f)).toString()).toBe('ok')
  await put(file.path, 'no')
  await expect(verified(root, f)).rejects.toThrow('校验失败')
  await rm(join(root, file.path))
  await symlink(join(root, path), join(root, file.path))
  await expect(verified(root, f)).rejects.toThrow('路径无效')
  const m = make()
  m.accepted_artifacts.preview.path = dir + '/artifacts/../manifest.yaml'
  await put(path, m)
  expect((await readCatalog(root)).runs[0].files[0].issue).toBeTruthy()
  m.run.run_id = 'another'
  await put(path, m)
  expect((await readCatalog(root)).runs[0].issue).toBeTruthy()
})
test('observes atomic manifest replacements', async () => {
  let snapshot: Catalog | undefined
  const watcher = new ManifestWatcher(root, (s) => (snapshot = s))
  watcher.start()
  try {
    await vi.waitFor(() => expect(snapshot?.runs[0]?.status).toBe('running'))
    await new Promise((r) => setTimeout(r, 500))
    const m = make()
    m.run.status = 'abandoned'
    await put(path + '.part', m)
    await rename(join(root, path + '.part'), join(root, path))
    await vi.waitFor(
      () => expect(snapshot?.runs[0]?.status).toBe('abandoned'),
      { timeout: 3000 },
    )
  } finally {
    await watcher.close()
  }
})
test('uses the active production block and ignores historical failures after recovery', async () => {
  const m = make()
  const block = {
    stage: 'check',
    blocked_reason_code: 'PINNED_DOMAIN_PACK_CONTENT_MISMATCH',
  }
  const run = { ...m.run, domain_skill_pack_version: '1.128.0' }
  await put(path, { ...m, run, production_block: block })
  const current = (await readCatalog(root)).runs[0]
  expect(current.packVersion).toBe('1.128.0')
  expect(current.block).toEqual({
    stage: 'check',
    code: block.blocked_reason_code,
  })
  expect(focusStage(current)?.id).toBe('check')
  await put(path, { ...m, run, resolved_production_blocks: [block] })
  expect((await readCatalog(root)).runs[0].block).toBeUndefined()
})

test('serves verified files and rechecks versions without a host or runtime', async () => {
  const service = new WorkflowService(root, () => {})
  try {
    await service.refresh()
    const run = service.snapshot!.runs[0]
    expect((await service.file(run.files[0].id)).data.toString()).toBe('ok')
    await expect(service.file('unknown')).rejects.toThrow('不在清单内')
    expect(await service.summary(run)).toEqual({
      drawing: drawing_type,
      stages: [
        { id: 'prepare', status: 'completed' },
        { id: 'check', status: 'pending' },
      ],
      block: undefined,
    })
    await put(path, JSON.stringify(make()) + ' ')
    await expect(service.selectedRun(run)).rejects.toThrow('任务清单已变化')
    await expect(service.summary(run)).rejects.toThrow('材料版本已变化')
  } finally {
    await service.close()
  }
})

test('read-only review pins the project, pack, task and handoff until restoration', async () => {
  const pack = 'test_pack'
  const packPath = 'domain_skill_packs/' + pack + '/manifest.yaml'
  await mkdir(join(root, 'domain_skill_packs', pack), { recursive: true })
  const packDoc = { version: '1.128.0', drawing_type, name: pack }
  const packHash = digest(JSON.stringify(packDoc))
  const doc = make()
  Object.assign(doc.run, {
    domain_skill_pack: pack,
    domain_skill_pack_version: packDoc.version,
    domain_skill_pack_manifest_sha256: packHash,
  })
  await put(packPath, packDoc)
  await put(path, doc)
  const pin = {
    pack,
    packHash,
    packVersion: packDoc.version,
    task: 'project',
    run: id,
    store: 'store',
    drawing: drawing_type,
    version: digest(JSON.stringify(doc)),
  }
  const handoff = doc.stages[0].handoff!
  const config = {
    root,
    project: digest(root),
    pin,
    metadata: {
      [path]: pin.version,
      [packPath]: packHash,
      [handoff]: digest(receipt),
      '.codex/tasks/project/task.yaml': digest(
        await readFile(join(root, '.codex/tasks/project/task.yaml')),
      ),
    },
  }
  await expect(
    openReview({ ...config, project: 'other' }, () => {}),
  ).rejects.toThrow('项目根目录')
  await expect(
    readPinnedRun(root, { ...pin, packVersion: '1.129.0' }),
  ).rejects.toThrow('Pack')
  await expect(readPinnedRun(root, { ...pin, store: 'other' })).rejects.toThrow(
    '任务索引',
  )
  const review = await openReview(config, () => {})
  try {
    const initial = review.snapshot().run!
    expect((await review.file(initial.files[0].id))?.data.toString()).toBe('ok')
    await put(handoff, receipt + ' ')
    await expect(review.file(initial.files[0].id)).rejects.toThrow('快照')
    await review.refresh()
    expect(review.snapshot().run).toBeNull()
    await put(handoff, receipt)
    await review.refresh()
    expect(review.snapshot().run).toEqual(initial)
  } finally {
    await review.close()
  }
})

import { test, expect } from 'vitest'
import { join } from 'node:path'
import { appendFile, readFile, rm, symlink } from 'node:fs/promises'
import { digest } from '@dsh/server'
import { project } from '../fixtures/drawing-project.mjs'
import { openRepository } from '../../bundles/dsh-ai-design/src/project/repository.ts'
import { resolveBinding } from '../../bundles/dsh-ai-design/src/project/manifest.ts'
import { deliveryReceipt } from '../../bundles/dsh-ai-design/src/project/artifacts.ts'
import { stageProject } from '../../bundles/dsh-ai-design/src/project/snapshot.ts'

test('artifact access is scoped by project and rechecks handoffs even without a watcher event', async () => {
  const { root, pin, dir } = await project()
  const stores = []
  try {
    const snapshot = await stageProject(join(root, 'copy'), root, pin)
    for (const config of [
      { root, pin, project: digest(root), metadata: {} },
      snapshot.config,
    ]) {
      stores.push(await openRepository(config, () => {}))
    }
    const [first, second] = stores
    const file = first.snapshot().run.files[0]
    expect((await first.file(file.id)).file.sha256).toBe(file.sha256)
    expect(await second.file(file.id)).toBeUndefined()
    await appendFile(join(root, dir, 'handoffs/analysis.json'), ' ')
    await expect(first.file(file.id)).rejects.toThrow(/交接/)
  } finally {
    await Promise.all(stores.map((s) => s.close()))
    await rm(root, { recursive: true, force: true })
  }
})
test('a copied manifest, alias or foreign Run artifact cannot become a binding', async () => {
  const { root, dir, put } = await project()
  try {
    const path = dir + '/manifest.yaml'
    const doc = JSON.parse(await readFile(join(root, path), 'utf8'))
    await put('copy.yaml', doc)
    await symlink(join(root, path), join(root, 'alias.yaml'))
    for (const name of ['copy.yaml', 'alias.yaml', '../outside.yaml'])
      await expect(resolveBinding(root, name)).rejects.toThrow()
    const other = await put(
      dir.replace('r001', 'r002') + '/artifacts/base.dxf',
      'base',
    )
    doc.inputs[0].path = other.path
    await put(path, doc)
    await expect(resolveBinding(root, path)).rejects.toThrow(/来源/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
test('receipt must match the authorized store, Run and digest', async () => {
  const { root, pin, put } = await project()
  try {
    const base = '.codex/stores/demo/deliverables'
    const ref = await put(
      base + '/ceiling-layout/' + pin.task + '/' + pin.run + '/receipt.yaml',
      'receipt',
    )
    const index = (store) =>
      put(base + '/index.yaml', { store, drawings: { [pin.drawing]: ref } })
    await index(pin.store)
    expect(await deliveryReceipt(root, pin)).toBe(ref.sha256)
    await expect(
      deliveryReceipt(root, { ...pin, run: 'r002' }),
    ).rejects.toThrow()
    await index('other')
    await expect(deliveryReceipt(root, pin)).rejects.toThrow()
    await index(pin.store)
    await put(ref.path, 'changed')
    await expect(deliveryReceipt(root, pin)).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

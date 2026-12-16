import { readdir, readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { digest, safeFile } from '../artifacts/files.ts'
import type { Run, Catalog, DrawingFile } from '@dsh/shared/types/workflow'

const name = z.string().regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u)
const runRef = z.object({
  run_id: name,
  drawing_type: name,
  status: z.string().optional(),
  created_at: z.string().optional(),
})
const indexSchema = z.object({
  task: z.object({ task_id: name }),
  stores: z.record(name, z.object({ runs: z.array(runRef).default([]) })),
})
const artifact = z.object({
  path: z.string(),
  sha256: z.string(),
  bytes: z.number().optional(),
  revision: z.union([z.string(), z.number()]).optional(),
  role: z.string().optional(),
})
const manifest = z.object({
  task: z.object({ task_id: name, store_id: name }),
  run: runRef.extend({
    domain_skill_pack: z.string().optional(),
    domain_skill_pack_manifest_sha256: z.string().optional(),
    domain_skill_pack_version: z.string().nullish(),
    status: z.string(),
    updated_at: z.string().optional(),
  }),
  production_block: z
    .object({
      stage: name,
      blocked_reason_code: z.string().nullish(),
      failure_kind: z.string().nullish(),
    })
    .nullish(),
  stages: z.array(
    z.object({
      id: name,
      status: z.string(),
      required_outputs: z.array(z.object({ slot: z.string() })).optional(),
      depends_on: z.array(name).default([]),
      gate: z.object({ type: z.string() }).nullish(),
      handoff: z.string().nullish(),
      handoff_sha256: z.string().nullish(),
    }),
  ),
  inputs: z.array(artifact).default([]),
  accepted_artifacts: z.record(z.string(), artifact).default({}),
})
const handoff = z.object({
  stage: name,
  run_id: name,
  status: z.literal('completed'),
  outputs: z.array(artifact),
})
async function read(root: string, path: string) {
  const { absolute, size } = await safeFile(root, path)
  if (size > 16 * 1024 * 1024) throw Error('索引超出限制')
  const data = await readFile(absolute)
  return {
    hash: digest(data),
    doc: parse(data.toString(), { maxAliasCount: 25 }),
  }
}

async function readRun(
  root: string,
  task: string,
  store: string,
  ref: z.infer<typeof runRef>,
  pin?: RunPin,
): Promise<Run> {
  const id = ref.run_id,
    base = '.codex/tasks/' + task + '/',
    prefix = base + 'runs/' + id + '/'
  const result: Run = {
    key: digest(task + '\0' + id),
    task,
    store,
    id,
    drawing: ref.drawing_type,
    status: 'unknown',
    updated: ref.created_at ?? '',
    version: '',
    files: [],
    stages: [],
  }
  try {
    const { hash, doc } = await read(root, prefix + 'manifest.yaml')
    const m = manifest.parse(doc)
    if (
      m.run.run_id !== id ||
      m.task.store_id !== store ||
      m.task.task_id !== task ||
      m.run.drawing_type !== ref.drawing_type
    )
      throw Error('任务标识不匹配')
    if (
      pin &&
      (hash !== pin.version ||
        m.run.domain_skill_pack !== pin.pack ||
        m.run.domain_skill_pack_version !== pin.packVersion ||
        m.run.domain_skill_pack_manifest_sha256 !== pin.packHash)
    )
      throw Error('清单或 Pack 已变化')
    result.version = hash
    result.status = m.run.status
    result.packVersion = m.run.domain_skill_pack_version ?? undefined
    const block = m.production_block
    if (
      block &&
      m.stages.some((s) => s.id === block.stage && s.status !== 'completed')
    ) {
      result.block = {
        stage: block.stage,
        kind: block.failure_kind ?? undefined,
        code: block.blocked_reason_code || block.failure_kind || '原因未记录',
      }
    }
    result.updated = m.run.updated_at ?? result.updated
    const owners = new Map<string, string>(),
      slots = new Map<string, string>()
    for (const s of m.stages) {
      const stage: Run['stages'][number] = {
        id: s.id,
        status: s.status,
        depends: s.depends_on,
        human: s.gate?.type === 'human',
      }
      result.stages.push(stage)
      if (s.status !== 'completed') continue
      try {
        if (
          !s.handoff?.startsWith(prefix + 'handoffs/') ||
          s.handoff.split('/').includes('..')
        )
          throw Error()
        const h = await read(root, s.handoff)
        const record = handoff.parse(h.doc)
        if (
          h.hash !== s.handoff_sha256 ||
          record.stage !== s.id ||
          record.run_id !== id
        )
          throw Error()
        for (const requirement of s.required_outputs ?? [])
          slots.set(requirement.slot, s.id)
        for (const f of record.outputs)
          owners.set(f.path + '#' + f.sha256, s.id)
      } catch {
        stage.issue = '交接记录缺失或校验失败'
      }
    }
    const add = async (
      slot: string,
      f: z.infer<typeof artifact>,
      input: boolean,
    ) => {
      const path = f.path,
        format = extname(path).slice(1).toLowerCase()
      const stage = input
        ? undefined
        : (owners.get(path + '#' + f.sha256) ?? slots.get(slot))
      const file: DrawingFile = {
        id: digest(result.key + '|' + slot + '|' + path + '|' + f.sha256),
        slot,
        name: basename(path),
        format,
        path,
        sha256: f.sha256,
        bytes: f.bytes ?? 0,
        stage,
        group: input
          ? 'input'
          : /^(final-|accepted-final-|export-)|-delivery$/.test(slot)
            ? 'final'
            : 'output',
        revision:
          f.revision?.toString() ??
          path
            .match(/\.(v\d+)\./g)
            ?.at(-1)
            ?.slice(1, -1),
      }
      if (
        ![
          prefix + 'artifacts/',
          base + 'asset-store/' + store + '/',
          base + 'shared/' + store + '/',
          '.codex/shared-artifacts/objects/sha256/',
          '.codex/stores/' + store + '/deliverables/',
        ].some((p) => path.startsWith(p)) ||
        path.split('/').some((p) => !p || p === '..' || p === '.') ||
        !/^([a-f0-9]{64})$/.test(f.sha256)
      )
        file.issue = '来源未通过校验'
      else
        try {
          const { size } = await safeFile(root, path)
          if (f.bytes !== undefined && size !== f.bytes)
            file.issue = '大小不匹配'
          file.bytes = size
        } catch {
          file.issue = '文件不可用'
        }
      result.files.push(file)
    }
    for (const f of m.inputs) await add(f.role ?? 'input', f, true)
    for (const [slot, f] of Object.entries(m.accepted_artifacts))
      await add(slot, f, false)
  } catch {
    result.issue = '无法读取或验证 Run 清单，请检查项目文件'
  }
  return result
}
export async function readCatalog(root: string) {
  const catalog: Catalog = { tasks: [], runs: [], warnings: [] }
  const base = root + '/.codex/tasks'
  const entries = await readdir(base, { withFileTypes: true }).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  for (const ent of entries) {
    if (!ent.isDirectory() || !name.safeParse(ent.name).success) continue
    try {
      const task = indexSchema.parse(
        (await read(root, '.codex/tasks/' + ent.name + '/task.yaml')).doc,
      )
      if (task.task.task_id !== ent.name) throw Error()
      catalog.tasks.push(ent.name)
      for (const [store, entry] of Object.entries(task.stores)) {
        for (const ref of entry.runs)
          catalog.runs.push(await readRun(root, ent.name, store, ref))
      }
    } catch {
      catalog.warnings.push(ent.name + ' 的任务索引无法读取')
    }
  }
  catalog.runs.sort((a, b) => b.updated.localeCompare(a.updated))
  return catalog
}

export type RunPin = {
  task: string
  store: string
  run: string
  drawing: string
  version: string
  pack: string
  packHash: string
  packVersion: string
}

// Resolve just the authorized index entry, never enumerate adjacent tasks or runs.
export async function readPinnedRun(root: string, pin: RunPin) {
  const { task, store, run, pack } = pin
  for (const value of [task, store, run, pack]) name.parse(value)
  const index = indexSchema.parse(
    (await read(root, '.codex/tasks/' + task + '/task.yaml')).doc,
  )
  const refs = index.stores[store]?.runs.filter((r) => r.run_id === run)
  if (
    index.task.task_id !== task ||
    refs?.length !== 1 ||
    refs[0].drawing_type !== pin.drawing
  )
    throw Error('任务索引不匹配')
  const packFile = await read(
    root,
    'domain_skill_packs/' + pack + '/manifest.yaml',
  )
  if (
    packFile.hash !== pin.packHash ||
    packFile.doc.name !== pack ||
    packFile.doc.version !== pin.packVersion ||
    packFile.doc.drawing_type !== pin.drawing
  )
    throw Error('Pack 不匹配')
  const result = await readRun(root, task, store, refs[0], pin)
  if (result.issue || result.stages.some((s) => s.issue))
    throw Error('清单或交接校验失败')
  return result
}

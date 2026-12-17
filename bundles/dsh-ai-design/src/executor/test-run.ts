import type { DrawingPin } from '../types/drawing.ts'
import { z } from 'zod'
import { DatabaseSync } from 'node:sqlite'
import { readFile, realpath, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { digest, verified } from '@dsh/server'
import { preflight, checked, stage } from './preflight.ts'
import { python } from './process.ts'

type Subject = { session: string; role: string }
type Get = (key: string) => unknown
const ref = z.object({
  path: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})
type Ref = z.infer<typeof ref>
const cadSchema = z.object({
  schema: z.string(),
  status: z.string(),
  outputs: z.record(z.string(), ref),
})
const generation = cadSchema.extend({
  mode: z.string(),
  run_id: z.string(),
  promotable: z.boolean(),
  failure_kind: z.string().nullish(),
})
const reviewSchema = z.looseObject({
  schema: z.string(),
  status: z.string(),
  design_package_sha256: z.string(),
})
const approvalSchema = ref.extend({
  identity: z.string(),
  candidate: z.string(),
  user: z.string(),
})
type Approval = z.infer<typeof approvalSchema>
const entrySchema = z.looseObject({
  identity: z.string(),
  status: z.enum(['running', 'completed', 'failed', 'unknown', 'cancelled']),
  files: z.array(ref),
  path: z.string().optional(),
  candidate: z.string().optional(),
  reason: z.string().optional(),
})
type Entry = z.infer<typeof entrySchema>
type Outcome = Pick<Entry, 'status' | 'files' | 'candidate' | 'reason' | 'path'>

const generate = 'drawing_generate_candidate',
  validate = 'drawing_validate_candidate',
  apply = 'drawing_apply_approved_candidate'
const requireValue: (ok: unknown, message?: string) => asserts ok = (
  ok,
  message = 'Invalid receipt',
) => {
  if (!ok) throw Error(message)
}
const hash = (value: unknown) => digest(JSON.stringify(value))
const routes = [
  [
    'target_ceiling_design_review',
    'target_design_review',
    'review-target-ceiling-design',
    'review_target_ceiling_design.py',
  ],
  [
    'target_ceiling_application',
    'target_ceiling_application',
    'apply-target-ceiling-layout',
    'apply_target_ceiling_layout.py',
  ],
]

// Host-only factory. No project selection, paths or decisions in tool arguments.
// The test harness owns the entire disposable directory, including its Python code.
export async function bindTestRun(root: string, configuration: DrawingPin) {
  const pin = structuredClone(configuration)
  requireValue(
    pin.task === 'drawing-sandbox' &&
      dirname(root) === (await realpath(tmpdir())) &&
      root === (await realpath(root)) &&
      /^drawing-test-[\w-]+$/.test(root.split('/').at(-1) ?? ''),
    'Test project required',
  )
  const dir = join(root, '.codex/tasks', pin.task, 'runs', pin.run)
  async function evidence(signal?: AbortSignal) {
    const { pack, run, base, inputs, skillHash } = await preflight(
      root,
      pin,
      signal,
    )
    requireValue(
      !run.block &&
        run.stages.some((s) => s.id === stage && s.status === 'pending'),
      'Stage not eligible',
    )
    for (const file of run.files) await verified(root, file)
    const scripts = [join(base, pack.production_safety.entrypoint)]
    const hashes = [skillHash]
    for (const [key, binding, skill, file] of routes) {
      const route = pack.command_registry[key]
      const path = 'skills/' + skill
      requireValue(
        route.owner_skill === skill &&
          route.implementation === path + '/scripts/' + file &&
          pack.skill_bindings[binding] === path + '/SKILL.md',
        'Invalid Skill',
      )
      hashes.push(digest(await checked(root, join(base, path, 'SKILL.md'))))
      scripts.push(join(base, route.implementation))
    }
    for (const script of scripts)
      hashes.push(digest(await checked(root, script)))
    const baseFiles = run.files.filter(
      (f) => f.slot === 'target-floor-plan-source' && f.group === 'input',
    )
    requireValue(baseFiles.length === 1, 'Missing base')
    return {
      identity: hash([pin.version, pin.packHash, inputs, hashes]),
      scripts,
      baseFile: join(root, baseFiles[0].path),
      style: resolve(base, pack.fixed_knowledge.ceiling_drawing_style.path),
    }
  }
  const baseline = await evidence()
  const out = join(dir, 'artifacts/sandbox')
  await mkdir(out, { recursive: true })
  requireValue((await realpath(out)) === out)
  // Separate advisory lock so the durable "running" record survives host death.
  async function exclusive<T>(
    fn: (
      get: Get,
      put: (key: string, value: unknown) => void,
      transaction: (action: () => void) => void,
    ) => T | Promise<T>,
  ): Promise<T> {
    const lock = new DatabaseSync(join(dir, '.drawing-lock'))
    try {
      try {
        lock.exec('BEGIN EXCLUSIVE')
      } catch {
        throw Error('Run busy')
      }
      const db = new DatabaseSync(join(dir, '.drawing-history'))
      try {
        db.exec(
          'CREATE TABLE IF NOT EXISTS history (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
        )
        const get: Get = (k: string) =>
          JSON.parse(
            String(
              db.prepare('SELECT value FROM history WHERE key=?').get(k)
                ?.value ?? 'null',
            ),
          )
        const put = (k: string, v: unknown) =>
          db
            .prepare('INSERT OR REPLACE INTO history VALUES(?,?)')
            .run(k, JSON.stringify(v))
        const transaction = (fn: () => void) => {
          db.exec('BEGIN IMMEDIATE')
          fn()
          db.exec('COMMIT')
        }
        const active = get('active')
        if (active)
          transaction(() => {
            const key = z.string().parse(active)
            put(key, { ...entrySchema.parse(get(key)), status: 'unknown' })
            put('active', null)
          })
        return await fn(get, put, transaction)
      } finally {
        db.close()
      }
    } finally {
      lock.close()
    }
  }
  const current = async (signal?: AbortSignal) =>
    requireValue(
      (await evidence(signal)).identity === baseline.identity,
      'Changed input',
    )
  async function verify(input: unknown) {
    const record = entrySchema.parse(input)
    requireValue(
      record?.identity === baseline.identity,
      'Stale or missing result',
    )
    for (const f of record.files) await checked(root, f.path, f.sha256)
    return record
  }
  async function ready(get: Get, name: string) {
    const result = await verify(get(name))
    requireValue(result.status === 'completed', 'Prior stage incomplete')
    return result
  }
  async function execute(
    name: string,
    prior: Entry | undefined,
    decision: Approval | undefined,
    signal?: AbortSignal,
  ): Promise<Outcome> {
    const files: Ref[] = []
    async function file(path: string, expected?: string) {
      const bytes = await checked(root, path, expected)
      files.push({ path, sha256: digest(bytes) })
      return bytes
    }
    const invoke = (i: number, args: string[]) =>
      python(root, baseline.scripts[i], args, { signal, timeout: 300000 })
    const reviewPath = join(out, 'review.json')
    if (name === generate) {
      const { data, code } = await invoke(0, [
        '--run',
        dir,
        '--mode',
        'candidate',
      ])
      const path = resolve(root, z.string().parse(data.receipt))
      requireValue(
        path.startsWith(join(dir, 'artifacts/target/candidates') + '/') &&
          path.endsWith('/execution.json'),
      )
      const receipt = generation.parse(
        JSON.parse((await file(path)).toString()),
      )
      requireValue(
        receipt.schema === 'ceiling-design-execution/v2' &&
          receipt.mode === 'candidate' &&
          receipt.run_id === pin.run &&
          receipt.status === data.status &&
          data.mode === 'candidate',
      )
      if (
        receipt.status === 'blocked' &&
        receipt.promotable === false &&
        receipt.failure_kind
      )
        return { status: 'failed', reason: receipt.failure_kind, files }
      requireValue(
        code === 0 && receipt.status === 'pass' && receipt.promotable === true,
      )
      for (const f of Object.values(receipt.outputs)) {
        requireValue(
          resolve(root, f.path).startsWith(dirname(path) + '/') &&
            /^[a-f0-9]{64}$/.test(f.sha256),
        )
        await file(f.path, f.sha256)
      }
      const design = receipt.outputs.design_package
      const doc = z
        .object({ schema: z.string(), status: z.string() })
        .parse(
          JSON.parse(
            (await checked(root, design.path, design.sha256)).toString(),
          ),
        )
      requireValue(
        doc.schema === 'target-ceiling-design-package/v2' &&
          doc.status === 'needs_review',
      )
      return {
        status: 'completed',
        candidate: design.sha256,
        path: resolve(root, design.path),
        files,
      }
    }
    requireValue(prior?.path)
    const args = ['--design-package', prior.path]
    if (name === validate) {
      const observation = join(out, 'observation.json')
      const visual = reviewSchema.parse(
        JSON.parse((await file(observation)).toString()),
      )
      requireValue(
        visual.status === 'completed' &&
          visual.schema === 'target-ceiling-design-visual-review/v3' &&
          visual.design_package_sha256 === prior.candidate,
      )
      const { code, data } = await invoke(1, [
        ...args,
        '--visual-observation',
        observation,
        '--output',
        reviewPath,
      ])
      const review = reviewSchema.parse(
        JSON.parse((await file(reviewPath)).toString()),
      )
      requireValue(
        code === 0 &&
          review.schema === 'target-ceiling-design-review/v2' &&
          review.design_package_sha256 === prior.candidate &&
          review.status === data.status &&
          ['pass', 'needs_review'].includes(review.status),
      )
      return { status: data.status === 'pass' ? 'completed' : 'failed', files }
    }
    requireValue(decision)
    const dxf = join(out, 'output.dxf'),
      preview = join(out, 'preview.png'),
      cad = join(out, 'cad.json')
    const { code, data } = await invoke(2, [
      ...args,
      '--design-review',
      decision.path,
      '--base-dxf',
      baseline.baseFile,
      '--drawing-style',
      baseline.style,
      '--dxf-output',
      dxf,
      '--preview-output',
      preview,
      '--cad-output',
      cad,
    ])
    const receipt = cadSchema.parse(JSON.parse((await file(cad)).toString()))
    requireValue(
      code === 0 &&
        data.status === 'completed' &&
        receipt.status === 'completed' &&
        receipt.schema === 'target-ceiling-cad-output/v1',
    )
    for (const [key, path] of Object.entries({ dxf, preview })) {
      const f = receipt.outputs[key]
      requireValue(
        resolve(root, f.path) === path && /^[a-f0-9]{64}$/.test(f.sha256),
      )
      await file(path, f.sha256)
    }
    return { status: 'completed', files }
  }
  function endpoint(origin: string, { session, role }: Subject) {
    return async (
      name: string,
      args: Record<string, unknown>,
      request: string,
      signal?: AbortSignal,
    ) => {
      requireValue(
        session &&
          role === 'project-orchestrator' &&
          [generate, validate, apply].includes(name),
        'Unauthorized',
      )
      requireValue(
        typeof request === 'string' &&
          request &&
          args.version === pin.version &&
          Object.keys(args).every(
            (k) => k === 'version' || (name !== generate && k === 'candidate'),
          ),
        'Invalid request',
      )
      return exclusive(async (get, put, transaction) => {
        const id = 'request:' + hash([session, request])
        const key = hash([name, baseline.identity, args.candidate])
        requireValue(!get(id) || get(id) === key, 'Request conflict')
        await current(signal)
        let prior, decision
        if (name !== generate) {
          prior = await ready(get, generate)
          requireValue(prior.candidate === args.candidate, 'Stale candidate')
        }
        if (name === apply) {
          await ready(get, validate)
          decision =
            approvalSchema.nullish().parse(get('approval')) ?? undefined
          requireValue(
            decision &&
              prior &&
              decision.candidate === prior.candidate &&
              decision.identity === baseline.identity,
            'Approval required',
          )
          await checked(root, decision.path, decision.sha256)
        }
        put(id, key)
        const previous = get(name)
        const summary = ({ status, candidate, reason, files }: Outcome) => ({
          status,
          ...(candidate ? { candidate } : {}),
          ...(reason ? { reason } : {}),
          ...(files.length
            ? {
                receipt: files.at(name === generate || name === apply ? 0 : -1)!
                  .sha256,
              }
            : {}),
        })
        if (previous) return summary(await verify(previous))
        const entry = {
          version: pin.version,
          inputCandidate: args.candidate,
          request,
          session,
          origin,
          role,
          name,
          stage,
          run: pin.run,
          task: pin.task,
          identity: baseline.identity,
          status: 'running',
          files: [],
        }
        transaction(() => {
          put(name, entry)
          put('active', name)
        })
        let result: Outcome
        try {
          result = await execute(name, prior, decision, signal)
          await current(signal)
          if (prior) await verify(prior)
          if (decision) {
            await ready(get, validate)
            await checked(root, decision.path, decision.sha256)
          }
          await verify({ ...entry, ...result })
          signal?.throwIfAborted()
        } catch {
          result = {
            status: signal?.aborted ? 'cancelled' : 'unknown',
            reason: signal?.aborted ? 'cancelled' : 'unverified_result',
            files: [],
          }
        }
        transaction(() => {
          put(name, { ...entry, ...result })
          put('active', null)
        })
        return summary(result)
      })
    }
  }
  return {
    panel: (subject: Subject) => endpoint('panel', subject),
    agent: (subject: Subject) => endpoint('agent', subject),
    history: () =>
      exclusive((get) => [generate, validate, apply].map(get).filter(Boolean)),
    // Only the authenticated human interaction handler receives this capability.
    approve: (user: string, candidate: string) =>
      exclusive(async (get, put) => {
        await current()
        requireValue(
          user &&
            candidate === (await ready(get, generate)).candidate &&
            !get('approval'),
          'Invalid decision',
        )
        await ready(get, validate)
        const review = reviewSchema.parse(
          JSON.parse(await readFile(join(out, 'review.json'), 'utf8')),
        )
        const path = join(out, 'accepted.json')
        const bytes = JSON.stringify({ ...review, status: 'accepted' })
        await writeFile(path, bytes, { flag: 'wx' })
        put('approval', {
          identity: baseline.identity,
          user,
          candidate,
          path,
          sha256: digest(bytes),
        })
      }),
  }
}

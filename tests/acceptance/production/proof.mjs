// Read-only cross-check of the DSH journal and the independently written project.
import { globSync, readFileSync, realpathSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import assert from 'node:assert/strict'
import { digest, verified, safeFile } from '@dsh/server'
import pin from '../ceiling-layout/project.json' with { type: 'json' }
import release from '../../../releases/current.json' with { type: 'json' }

export async function proof(dir) {
  const base = realpathSync(dir)
  assert(base.startsWith(resolve('.dsh/production-test-')))
  const project = join(base, 'project')
  const load = (p) => readFileSync(join(project, p))
  const json = (p) => JSON.parse(load(p))
  const rows = (s) =>
    s
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
  const calls = rows(readFileSync(join(base, 'calls.jsonl'), 'utf8'))
  const names = [
    'drawing_get_run',
    'drawing_request_confirmation',
    'drawing_publish_approved',
    'drawing_get_run',
  ]
  assert.deepEqual(
    calls.map((c) => c.name),
    names,
  )
  const session = calls[0].session
  assert.match(session, /^session-[0-9a-f-]+$/)
  const [file, ...extra] = globSync(
    'profiles/*/home/sessions/*/' + session + '/session.v4.jsonl.zstd',
    { cwd: base },
  )
  assert(file && !extra.length)
  const events = rows(
    zstdDecompressSync(readFileSync(join(base, file))).toString(),
  )
  const records = (type) =>
    events.filter((e) => e.type === type).map((e) => e.data)
  const context = records('request/context')[0]
  assert.equal(context.provider, 'drawing-codex')
  assert.equal(context.model, 'codex-default')
  const replies = records('assistant/message').map((d) => d.message)
  assert(replies.every((r) => r.source.provider === context.provider))
  const ids = calls.map((c) => c.callId)
  assert.equal(new Set(ids).size, 4)
  assert.deepEqual(
    records('tool/call').map((c) => c.callId),
    ids,
  )
  assert.deepEqual(
    records('tool/result').map((c) => c.message.toolCallId),
    ids,
  )
  const [before, approval, result, after] = calls.map((c) => c.result)
  assert.equal(before.version, pin.version)
  assert.equal(approval.status, 'approved')
  assert.equal(approval.candidate, pin.candidate)
  assert.equal(after.version, result.version)
  assert.equal(after.status, 'completed')
  assert.equal(after.position, 7)
  const reply = replies
    .at(-1)
    .content.filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
  for (const hash of [result.receipt, result.dxf, result.preview])
    assert(reply.includes(hash))
  const journal = join(
    '.codex/drawing-requests',
    digest(JSON.stringify([pin.task, pin.run, pin.version])),
  )
  assert.deepEqual(json(join(journal, 'completed.json')), result)
  const decision = json(join(journal, 'decision.json'))
  assert.equal(decision.session, session)
  assert.equal(decision.callId, ids[2])
  assert.equal(decision.preview, pin.preview)
  const check = json(join(journal, 'consistency.after.json'))
  assert.equal(check.issue_count, 0)
  assert.equal(check.run_status, 'completed')
  const raw = load(
    join('.codex/tasks', pin.task, 'runs', pin.run, 'manifest.yaml'),
  )
  assert.equal(digest(raw), result.version)
  const m = parse(raw.toString())
  assert.equal(m.stages.length, 7)
  assert(m.stages.every((s) => s.status === 'completed'))
  assert.deepEqual(
    m.confirmations.map((c) => c.id),
    [decision.id],
  )
  const index = parse(
    load('.codex/stores/' + pin.store + '/deliverables/index.yaml').toString(),
  )
  const ref = index.drawings[pin.drawing]
  assert.equal(ref.sha256, result.receipt)
  const receipt = parse(
    (
      await verified(project, {
        ...ref,
        bytes: (await safeFile(project, ref.path)).size,
      })
    ).toString(),
  )
  assert.equal(receipt.run_id, pin.run)
  const get = async (slot) => {
    const f = receipt.files[slot]
    assert.equal(f.sha256, m.accepted_artifacts[slot].sha256)
    return verified(project, f)
  }
  assert.equal(digest(await get('final-ceiling-layout-dxf')), result.dxf)
  assert.equal(
    digest(await get('final-ceiling-layout-preview')),
    result.preview,
  )
  const cad = JSON.parse(await get('final-ceiling-cad-output'))
  const review = JSON.parse(await get('final-ceiling-layout-review'))
  assert.equal(review.status, 'pass')
  assert.equal(review.summary.blocking_finding_count, 0)
  assert(Object.values(review.checks).every((v) => v === true))
  const installed = join(
    base,
    file.split('/home/sessions/')[0],
    'home/profiles/web/node_modules/dsh-ai-design/package.json',
  )
  const version = JSON.parse(readFileSync(installed)).version
  assert.equal(release.file, 'dsh-ai-design-' + version + '.tgz')
  const archive = readFileSync(join('releases', release.file))
  assert.equal(digest(archive), release.sha256)
  return {
    release,
    provider: context.provider,
    model: context.model,
    isolated: true,
    confirmation: 'simulated-owner',
    tools: names,
    stages: m.stages.length,
    confirmations: m.confirmations.length,
    issues: check.issue_count,
    fixtures: cad.summary.fixture_count,
    checks: review.checks,
    ...result,
  }
}
if (import.meta.main)
  console.log(JSON.stringify(await proof(process.argv[2]), null, 2))

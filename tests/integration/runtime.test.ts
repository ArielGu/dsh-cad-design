import { test, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Workspace } from '@dsh/legacy-web/main/sessions/workspace'
import type {
  HarnessOptions,
  AnalysisRequest,
} from '@dsh/legacy-web/main/runtime/harness'
import { engineOf } from '@dsh/shared/types/workspace'
import { action } from '@dsh/shared/contracts/client'

const roots: string[] = []
function setup(run: HarnessOptions['run']) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-runtime-'))
  roots.push(dir)
  const opts: HarnessOptions = {
    model: 'test',
    provider: 'local',
    history: join(dir, 'history.json'),
    probe: async () => {},
    run,
  }
  const create = (config: HarnessOptions | undefined) =>
    new Workspace(
      dir,
      {
        indexDir: dir,
        command: process.execPath,
        args: [resolve('tests/fixtures/codex-fixture.mjs')],
      },
      config,
    )
  return { create, opts, dir }
}
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})
const send = {
  type: 'send',
  engine: 'harness',
  text: '分析',
  model: 'test',
  effort: 'default',
} as const
test('restores native session and keeps old Codex links separate from matching native ids', async () => {
  const run = vi.fn(async (_: AnalysisRequest) => '只读结果')
  const { create, opts } = setup(run)
  writeFileSync(
    opts.history,
    JSON.stringify([
      {
        id: 'harness:abc',
        engine: 'harness',
        title: 'test',
        updated: 0,
        model: 'test',
        messages: [],
      },
    ]),
  )
  const w = create(opts)
  try {
    await w.start()
    await w.execute({
      type: 'send',
      text: '设计',
      model: 'mock',
      effort: 'high',
    })
    await w.execute({ ...send, id: 'harness:abc' })
    expect(engineOf('abc')).toBe('codex')
    expect(run.mock.calls[0][0]).toMatchObject({
      resume: true,
      sessionId: 'abc',
    })
    expect(w.state.chats.map((c) => c.id)).toEqual(['abc', 'harness:abc'])
    await expect(w.execute({ ...send, id: 'abc' })).rejects.toThrow('不能切换')
    await expect(
      w.execute({ ...send, run: { key: 'bad', version: 'v' } }),
    ).rejects.toThrow('正式运行')
    await expect(
      w.execute({ ...send, material: { key: 'bad', version: 'v' } }),
    ).rejects.toThrow('版本')
    expect(run).toHaveBeenCalledTimes(1)
  } finally {
    await w.stop()
  }
  const restored = create(opts)
  try {
    await restored.start()
    expect(restored.state.chats[0].messages?.at(-1)?.text).toBe('只读结果')
    expect(restored.state.pending).toHaveLength(0)
  } finally {
    await restored.stop()
  }
  const disabled = create(undefined)
  try {
    await disabled.start()
    expect(disabled.state.analysis).toBeUndefined()
    await expect(
      disabled.execute({ type: 'open', id: 'harness:abc' }),
    ).rejects.toThrow('未启用')
    expect(readFileSync(opts.history, 'utf8')).toContain('harness:abc')
  } finally {
    await disabled.stop()
  }
})
test('questions belong to one project and turn, duplicate answers and late updates are ignored', async () => {
  let current!: AnalysisRequest
  const { create, opts } = setup(async (request) => {
    current = request
    const answer = await request.ask(
      [{ id: 'q', question: '校核范围', isSecret: false, options: null }],
      request.signal,
    )
    return answer?.q ?? '取消'
  })
  const other = setup(async () => '')
  const w = create(opts),
    b = other.create(other.opts)
  try {
    await Promise.all([w.start(), b.start()])
    const { id } = await w.execute(send)
    const card = w.state.pending[0]
    const reply = {
      type: 'reply' as const,
      id: card.id,
      answers: { q: '收银台' },
      allow: true,
    }
    await expect(b.execute(reply)).rejects.toThrow()
    await w.execute(reply)
    await expect(w.execute(reply)).rejects.toThrow()
    const chat = w.state.chats[0]
    expect(chat.messages?.at(-1)?.text).toBe('收银台')
    const old = current
    await w.execute({ ...send, id })
    old.progress('迟到')
    expect(JSON.stringify(chat)).not.toContain('迟到')
    await expect(
      w.execute({ type: 'stop', id: id!, turn: card.turn! }),
    ).rejects.toThrow()
    await w.execute({ type: 'stop', id: id!, turn: chat.turn! })
    expect(w.state.pending).toHaveLength(0)
    expect(chat.messages?.at(-1)?.text).toBe('已停止分析')
  } finally {
    await Promise.all([w.stop(), b.stop()])
  }
})
test('missing SDK cannot take down Codex or silently route to it', async () => {
  const { create, opts } = setup(async () => '')
  const w = create({
    ...opts,
    probe: async () => {
      throw Error('missing')
    },
  })
  try {
    await w.start()
    expect(w.state.status).toBe('ready')
    expect(w.state.analysis?.available).toBe(false)
    await expect(w.execute(send)).rejects.toThrow('未就绪')
    expect(w.state.chats).toHaveLength(0)
    expect(action.safeParse({ ...send, engine: 'unknown' }).success).toBe(false)
  } finally {
    await w.stop()
  }
})
test('a crashed analysis process does not inherit the project or fall back to Codex', async () => {
  const { create, opts } = setup(async () => {
    throw Error('private diagnostic')
  })
  const w = create(opts)
  try {
    await w.start()
    await w.execute(send)
    await vi.waitFor(() => expect(w.state.chats[0]?.turn).toBeUndefined())
    expect(w.state.chats[0].messages?.at(-1)?.kind).toBe('error')
    expect(JSON.stringify(w.state)).not.toContain('private diagnostic')
    expect(w.state.chats).toHaveLength(1)
    await w.execute({
      type: 'send',
      text: 'still available',
      model: 'mock',
      effort: 'high',
    })
    await vi.waitFor(() => expect(w.state.pending[0]?.thread).toBe('abc'))
  } finally {
    await w.stop()
  }
})

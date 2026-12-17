import { afterEach, beforeEach, test, expect, vi } from 'vitest'
import { DrawingModel } from '../../bundles/dsh-ai-design/src/providers/main-model.ts'
const request = {
  model: 'codex-default',
  messages: [
    { role: 'system', content: [{ type: 'text', text: '绘图编排' }] },
    { role: 'user', content: [{ type: 'text', text: '当前阶段' }] },
  ],
  tools: [{ name: 'drawing_get_run', parameters: {} }, { name: 'shell' }],
}
beforeEach(() => vi.stubEnv('DSH_REVIEW', '/test'))
afterEach(() => vi.unstubAllEnvs())
const call = JSON.stringify({
  tool: 'drawing_get_run',
  arguments: '{}',
  text: '',
})
test('Codex routes only available drawing calls to the DSH loop', async () => {
  const run = vi.fn(async () => call)
  const out = await Array.fromAsync(new DrawingModel(run).stream(request))
  const input = run.mock.calls[0][0]
  expect(input.instructions).toContain('绘图编排')
  expect(input.instructions).not.toContain('shell')
  expect(input.outputSchema.properties.tool.enum).toEqual([
    'answer',
    'drawing_get_run',
  ])
  expect(out[2].block).toEqual({
    type: 'tool-call',
    name: 'drawing_get_run',
    arguments: '{}',
    id: out[1].id,
  })
  expect(out.at(-1).reason.kind).toBe('tool-calls')
})
test('DSH history and correlated results reach Codex, only decoded reply is streamed', async () => {
  const text = '已完成\n"终审"'
  const raw = JSON.stringify({ tool: 'answer', arguments: '{}', text })
  const run = vi.fn(async ({ delta }) => {
    for (const c of raw) delta(c)
    return raw
  })
  const messages = [
    ...request.messages,
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          id: 'a',
          name: 'drawing_get_run',
          arguments: '{}',
        },
        { type: 'reasoning', text: 'hidden' },
      ],
    },
    {
      role: 'tool',
      toolCallId: 'a',
      content: [{ type: 'text', text: 'completed' }],
    },
  ]
  const out = await Array.fromAsync(
    new DrawingModel(run).stream({ ...request, messages }),
  )
  expect(
    out
      .filter((c) => c.type === 'text-delta')
      .map((c) => c.text)
      .join(''),
  ).toBe(text)
  expect(out.at(-1).reason.kind).toBe('stop')
  const input = run.mock.calls[0][0]
  expect(input.text).not.toContain('hidden')
  expect(JSON.parse(input.text.split('\n')[0]).history.at(-1)).toMatchObject({
    toolCallId: 'a',
    content: [{ type: 'text', text: 'completed' }],
  })
})
test('foreign tools, unavailable calls, arbitrary commands and invalid argument shapes fail closed', async () => {
  for (const obj of [
    { tool: 'shell', arguments: '{}' },
    { tool: 'drawing_publish_approved', arguments: '{}' },
    { tool: 'drawing_get_run', arguments: '[]' },
    { tool: 'drawing_get_run', arguments: 'bad' },
  ]) {
    await expect(
      Array.fromAsync(
        new DrawingModel(async () => JSON.stringify(obj)).stream(request),
      ),
    ).rejects.toThrow()
  }
  await expect(
    Array.fromAsync(
      new DrawingModel(async () => call).stream({
        ...request,
        purpose: 'title',
      }),
    ),
  ).rejects.toThrow()
})
test('cancellation interrupts an in-flight inference before tool release', async () => {
  const stop = new AbortController()
  const run = async ({ signal }) => {
    stop.abort()
    signal.throwIfAborted()
    return call
  }
  await expect(
    Array.fromAsync(
      new DrawingModel(run).stream({ ...request, signal: stop.signal }),
    ),
  ).rejects.toThrow()
})

test('ambiguous tool replies and undeclared fields never release a call', async () => {
  for (const obj of [
    { ...JSON.parse(call), text: 'done' },
    { ...JSON.parse(call), other: true },
  ]) {
    const out = []
    const stream = new DrawingModel(async () => JSON.stringify(obj)).stream(
      request,
    )
    await expect(
      (async () => {
        for await (const chunk of stream) out.push(chunk)
      })(),
    ).rejects.toThrow()
    expect(out).toEqual([])
  }
})
test('an already cancelled request never starts the App Server', async () => {
  const run = vi.fn()
  await expect(
    Array.fromAsync(
      new DrawingModel(run).stream({ ...request, signal: AbortSignal.abort() }),
    ),
  ).rejects.toThrow()
  expect(run).not.toHaveBeenCalled()
})

import { test, expect, vi } from 'vitest'
import { confirmationFlow } from '../../bundles/dsh-ai-design/src/workflow/confirmation.ts'
const version = 'manifest',
  candidate = 'design'
function setup() {
  const controller = new AbortController()
  const publish = vi.fn(async () => ({ status: 'completed', receipt: 'hash' }))
  const prepare = vi.fn(async () => ({
    publish,
    summary: { version, candidate },
    preview: 'image',
  }))
  const delivered = vi.fn()
  const flow = confirmationFlow(prepare, () => {}, delivered)
  const request = {
    session: 'owner',
    name: 'drawing_request_confirmation',
    version,
    args: { version },
    callId: 'call',
    signal: controller.signal,
    valid: () => true,
  }
  async function open() {
    const answer = flow.execute(request)
    await Promise.resolve()
    const token = flow.snapshot().token
    const submit = {
      ...request,
      callId: 'issue',
      name: 'drawing_publish_approved',
      args: { request: token, version, candidate },
    }
    return { answer, token, submit }
  }
  return { open, controller, flow, request, publish, prepare, delivered }
}
test('model cannot supply a decision, choose a project, or publish before the matching preview and click', async () => {
  const { flow, request, open, publish, delivered } = setup()
  for (const args of [
    { version, action: 'approve' },
    { version, root: '/' },
    { version: 'old' },
  ])
    await expect(flow.execute({ ...request, args })).rejects.toThrow()
  const { answer, token, submit } = await open()
  await expect(flow.execute(submit)).rejects.toThrow()
  expect(flow.preview('other')).toBeUndefined()
  expect(flow.decide(token, version, candidate, 'approve')).toBe(false)
  expect(flow.preview(token)).toBe('image')
  for (const ids of [
    ['other', version, candidate],
    [token, 'old', candidate],
    [token, version, 'old'],
  ])
    expect(flow.decide(...ids, 'approve')).toBe(false)
  expect(flow.decide(token, version, candidate, 'approve')).toBe(true)
  expect(flow.decide(token, version, candidate, 'approve')).toBe(false)
  expect(await answer).toEqual({ status: 'approved', ...submit.args })
  for (const changes of [
    { session: 'other' },
    { valid: () => false },
    { args: { ...submit.args, request: 'wrong' } },
    { args: { ...submit.args, candidate: 'other' } },
  ])
    await expect(flow.execute({ ...submit, ...changes })).rejects.toThrow()
  expect(publish).not.toHaveBeenCalled()
  const done = flow.execute(submit)
  await expect(flow.execute(submit)).rejects.toThrow()
  expect(await done).toEqual(flow.snapshot())
  expect(delivered).toHaveBeenCalledOnce()
  expect(publish).toHaveBeenCalledOnce()
})
test.each(['cancelled', 'expired', 'rejected', 'close'])(
  'no write after %s',
  async (status) => {
    vi.useFakeTimers()
    try {
      const { open, flow, controller, publish } = setup()
      const { answer, token, submit } = await open()
      if (status === 'rejected')
        flow.decide(token, version, candidate, 'reject')
      if (status === 'cancelled') controller.abort()
      if (status === 'expired') vi.advanceTimersByTime(300001)
      if (status === 'close') flow.close()
      expect(await answer).toEqual({
        status: status === 'close' ? 'cancelled' : status,
      })
      expect(flow.preview(token)).toBeUndefined()
      await expect(flow.execute(submit)).rejects.toThrow()
      expect(publish).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  },
)
test('failed preflight cannot open a confirmation', async () => {
  const { flow, prepare, request } = setup()
  prepare.mockRejectedValueOnce(Error())
  await expect(flow.execute(request)).rejects.toThrow()
  expect(flow.snapshot()).toEqual({ status: 'blocked' })
})
test('ambiguous publication must be reconciled manually', async () => {
  const { open, flow, publish, request } = setup()
  const { token, answer, submit } = await open()
  flow.preview(token)
  flow.decide(token, version, candidate, 'approve')
  await answer
  publish.mockRejectedValueOnce(Error())
  await expect(flow.execute(submit)).rejects.toThrow(/暂停/)
  await expect(flow.execute(submit)).rejects.toThrow()
  await expect(flow.execute(request)).rejects.toThrow()
  expect(publish).toHaveBeenCalledOnce()
})

test('a previous approval never authorizes a newly rebound manifest', async () => {
  const { open, flow, publish } = setup()
  const { answer, token, submit } = await open()
  flow.preview(token)
  expect(flow.decide(token, version, candidate, 'approve')).toBe(true)
  await answer
  await expect(
    flow.execute({
      ...submit,
      version: 'new',
      args: { ...submit.args, version: 'new' },
    }),
  ).rejects.toThrow()
  expect(publish).not.toHaveBeenCalled()
  flow.close()
})
test('closing during preflight cannot resurrect a pending approval', async () => {
  const { flow, prepare, request } = setup()
  const check = Promise.withResolvers()
  prepare.mockReturnValueOnce(check.promise)
  const result = flow.execute(request)
  flow.close()
  check.resolve({ summary: { version, candidate } })
  expect(await result).toEqual({ status: 'cancelled' })
  expect(flow.snapshot().status).toBe('cancelled')
})
test('late publication after cancellation pauses without rebinding or retry', async () => {
  const { open, flow, publish, delivered, controller } = setup()
  const { answer, token, submit } = await open()
  flow.preview(token)
  flow.decide(token, version, candidate, 'approve')
  await answer
  const done = flow.execute(submit)
  controller.abort()
  await expect(done).rejects.toThrow(/暂停/)
  expect(delivered).not.toHaveBeenCalled()
  expect(publish).toHaveBeenCalledOnce()
  expect(flow.snapshot().status).toBe('paused')
})

import type { prepareDelivery } from './production.ts'
import { randomUUID } from 'node:crypto'

type Job = Awaited<ReturnType<typeof prepareDelivery>>
type Delivery = Awaited<ReturnType<Job['publish']>>
type Stop = 'cancelled' | 'expired' | 'rejected' | 'blocked'
type Answer =
  | { status: Stop }
  | { status: 'approved'; version: string; candidate: string; request: string }
type State = Partial<Job['summary']> & {
  token?: string
  status:
    | Stop
    | 'checking'
    | 'pending'
    | 'approved'
    | 'publishing'
    | 'paused'
    | 'completed'
}
type Call = {
  session: string
  name: string
  args: Record<string, unknown>
  callId: string
  signal: AbortSignal
  valid: () => boolean
  version: string
}

export function confirmationFlow(
  prepare: (signal: AbortSignal) => Promise<Job>,
  changed: () => void,
  delivered: (result: Delivery) => Promise<void>,
  ttl = 300000,
) {
  let state: State | undefined,
    job: Job | undefined,
    waiting: ((answer: Answer) => void) | undefined,
    timer: NodeJS.Timeout | undefined,
    owner: string | undefined,
    viewed = false
  const update = (status: State['status']) => {
    state = { ...state, status }
    changed()
  }
  function expire(status: Stop) {
    clearTimeout(timer)
    job = undefined
    const resolve = waiting
    waiting = undefined
    update(status)
    resolve?.({ status })
  }
  function stateChanged() {
    return state?.status !== 'checking'
  }
  function pending(token: string | null) {
    return state?.status === 'pending' && token === state.token
  }
  return {
    snapshot: () => state,
    preview(token: string | null) {
      if (!job || !pending(token)) return
      viewed = true
      return job.preview
    },
    decide(token: string, version: string, candidate: string, action: string) {
      if (
        !waiting ||
        !state ||
        !pending(token) ||
        version !== state.version ||
        candidate !== state.candidate
      )
        return false
      if (action === 'reject') {
        expire('rejected')
        return true
      }
      if (action !== 'approve' || !viewed) return false
      const resolve = waiting
      waiting = undefined
      update('approved')
      resolve({ status: 'approved', version, candidate, request: token })
      return true
    },
    close() {
      if (
        waiting ||
        state?.status === 'approved' ||
        state?.status === 'checking'
      )
        expire('cancelled')
    },
    async execute({
      name,
      args,
      session,
      callId,
      signal,
      valid,
      version,
    }: Call) {
      const request = name === 'drawing_request_confirmation'
      if (
        !valid() ||
        args.version !== version ||
        !callId ||
        Object.keys(args).some(
          (k) =>
            !(
              request ? ['version'] : ['version', 'candidate', 'request']
            ).includes(k),
        )
      )
        throw Error('会话或清单版本已失效')
      signal.throwIfAborted()
      if (request) {
        if (state) throw Error('已有审批记录，禁止重复申请')
        owner = session
        update('checking')
        try {
          job = await prepare(signal)
          signal.throwIfAborted()
          if (stateChanged() || !valid() || job.summary.version !== version)
            throw Error()
          state = { ...job.summary, status: 'pending', token: randomUUID() }
          const result = new Promise<Answer>((resolve) => {
            waiting = resolve
          })
          const cancel = () => {
            if (waiting) expire('cancelled')
          }
          signal.addEventListener('abort', cancel, { once: true })
          timer = setTimeout(() => expire('expired'), ttl)
          update('pending')
          try {
            return await result
          } finally {
            signal.removeEventListener('abort', cancel)
          }
        } catch {
          if (signal.aborted || stateChanged()) {
            expire('cancelled')
            return { status: 'cancelled' }
          }
          expire('blocked')
          throw Error('未通过候选、发布环境或交接校验，请检查原项目')
        }
      }
      if (
        name !== 'drawing_publish_approved' ||
        owner !== session ||
        state?.status !== 'approved' ||
        !job ||
        state.version !== version ||
        args.request !== state.token ||
        args.candidate !== state.candidate
      )
        throw Error('缺少当前会话的有效人工确认或请求已使用')
      clearTimeout(timer)
      update('publishing')
      try {
        const result = await job.publish(session, callId, valid, signal)
        signal.throwIfAborted()
        if (!valid()) throw Error('授权已失效')
        await delivered(result)
        state = { ...result }
        changed()
        return result
      } catch {
        update('paused')
        throw Error('出图已暂停，须人工核对清单和回执，禁止自动重试')
      } finally {
        job = undefined
      }
    },
  }
}

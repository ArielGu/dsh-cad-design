import React from 'react'
import type { Run } from '@dsh/shared/types/workflow'
export interface ReviewJob {
  status: 'running' | 'cancelled' | 'failed' | 'interrupted' | 'completed'
  stage: string
  version: string
  text?: string
  request: string
  origin: string
  attempt: number
  callId?: string
  threadId?: string
  turnId?: string
  inputs: { slot: string; revision: string; sha256: string }[]
  from: string
  role: string
  recipient?: string
}
export function Review({
  query,
  run,
  job,
}: {
  query: string
  run: Run
  job?: ReviewJob | null
}) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState(false)
  const active = job?.status === 'running'
  async function submit() {
    setBusy(true)
    setError(false)
    try {
      const res = await fetch(
        '/drawing/' + (active ? 'cancel' : 'review') + query,
        {
          method: 'POST',
          headers: {
            'x-request-id': active && job ? job.request : crypto.randomUUID(),
            'x-input-version': run.version,
          },
        },
      )
      if (!res.ok) throw Error()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      data-review={job?.status ?? 'ready'}
      style={{
        padding: '12px 16px',
        fontSize: 13,
        lineHeight: 1.6,
        borderBottom: '1px solid var(--line)',
        overflowWrap: 'anywhere',
      }}
    >
      <strong>Codex · 只读复核</strong>
      {(!job || active || ['cancelled', 'failed'].includes(job.status)) && (
        <button
          style={{ marginLeft: 12, color: '#086b54' }}
          disabled={busy || run.files.some((f) => f.issue)}
          onClick={submit}
        >
          {active ? '取消复核' : '复核当前阻塞'}
        </button>
      )}
      {!job && <div>仅发送阶段、阻塞代码与输入版本。使用本机账号额度。</div>}
      {job && (
        <>
          <div>
            {job.stage} · {job.version.slice(0, 12)}
          </div>
          <div style={{ whiteSpace: 'pre-wrap' }}>
            {job.text ||
              {
                running: '正在复核…',
                cancelled: '已取消',
                failed: '复核失败，请检查 Codex 登录与线程状态',
                interrupted: '运行中断，未重放',
                completed: '复核完成',
              }[job.status]}
          </div>
          <details>
            <summary>复核记录</summary>
            {job.origin === 'agent' ? '主对话' : '面板'} · 第 {job.attempt} 次
            <br />
            请求 {job.request}
            {job.callId && <div>工具调用 {job.callId}</div>}
            <br />
            线程 {job.threadId}
            <br />
            轮次 {job.turnId}
            <br />
            清单 {job.version}
            <br />
            {job.inputs.map((f) => (
              <div key={f.slot}>
                {f.slot} · {f.revision} · {f.sha256}
              </div>
            ))}
            {job.from} → {job.role} {job.recipient ? '→ ' + job.recipient : ''}
          </details>
        </>
      )}
      {error && <p role="alert">请求未完成，请刷新并核对复核记录。</p>}
    </section>
  )
}

export function TestRun({
  query,
  version,
}: {
  query: string
  version: string
}) {
  const [candidate, setCandidate] = React.useState('')
  const [status, setStatus] = React.useState('')
  async function run(action: string) {
    setStatus('running')
    try {
      const res = await fetch('/drawing/test' + query, {
        method: 'POST',
        headers: {
          'x-action': action,
          'x-request-id': crypto.randomUUID(),
          'x-input-version': version,
          'x-candidate':
            action === 'drawing_generate_candidate' ? '' : candidate,
        },
      })
      if (!res.ok) throw Error()
      const result = await res.json()
      if (result.candidate) setCandidate(result.candidate)
      setStatus(result.status)
    } catch {
      setStatus('请求被拒绝，请核对输入、校验和确认记录')
    }
  }
  return (
    <section aria-label="隔离测试">
      <strong>隔离测试项目</strong>
      <p style={{ overflowWrap: 'anywhere' }}>
        候选 SHA-256 {candidate || '待生成'}
      </p>
      <button
        disabled={status === 'running'}
        onClick={() => run('drawing_generate_candidate')}
      >
        生成测试候选
      </button>
      {candidate && (
        <>
          <button
            disabled={status === 'running'}
            onClick={() => run('drawing_validate_candidate')}
          >
            校验测试候选
          </button>
          <button
            disabled={status === 'running'}
            onClick={() => run('approve')}
          >
            确认此测试版本
          </button>
          <button
            disabled={status === 'running'}
            onClick={() => run('drawing_apply_approved_candidate')}
          >
            应用测试候选
          </button>
        </>
      )}
      <output>{status}</output>
    </section>
  )
}

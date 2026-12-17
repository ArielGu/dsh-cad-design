import React from 'react'
import type { DrawingFile } from '@dsh/shared/types/workflow'
import type { Flow } from '../runtime/host'
type Snapshot = NonNullable<ReturnType<Flow['snapshot']>>
export type DeliveryState = Omit<Snapshot, 'status'> & {
  status: Snapshot['status'] | 'idle'
  receipt?: string
  dxf?: string
  preview?: string
}
export function Delivery({
  job,
  query,
  files = [],
  version,
}: {
  job: DeliveryState
  query: string
  files?: DrawingFile[]
  version?: string
}) {
  const [ready, setReady] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, report] = React.useState('')
  const url = '/drawing/confirmation' + query
  const { token, candidate } = job
  if (
    job.status === 'pending' &&
    (!token || !candidate || !version || version !== job.version)
  )
    return <p role="alert">方案与清单不匹配，请重新核对。</p>
  const image = url + '&request=' + encodeURIComponent(token ?? '')
  async function decide(action: 'approve' | 'reject') {
    if (!token || !candidate || !version || busy) return
    setBusy(true)
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-request-id': token,
          'x-input-version': version,
          'x-candidate': candidate,
          'x-action': action,
        },
      })
      if (!response.ok) throw Error()
    } catch {
      report('未能核实操作结果，请刷新并核对申请状态。')
    }
  }
  const label = {
    idle: '正式出图 · 请在对话中发起申请',
    checking: '正在核对方案、校核回执和发布环境',
    pending: '请确认天花综合方案',
    approved: '已确认，等待主 Agent 调用出图工具',
    publishing: '正在登记确认、应用方案、终审并核验交付',
    completed: '正式出图完成',
    blocked: '方案或环境未通过检查，已停止',
    paused: '出图暂停，请核对项目清单和回执，勿重复提交',
    rejected: '已拒绝，未授权出图',
    expired: '授权已过期，未执行出图',
    cancelled: '申请已取消',
  }
  return (
    <section
      data-delivery={job.status}
      aria-live="polite"
      style={{
        margin: 12,
        padding: 16,
        borderRadius: 12,
        background: '#edf5f1',
        color: '#173b32',
        overflowWrap: 'anywhere',
      }}
    >
      <strong>{label[job.status]}</strong>
      {job.status === 'pending' && (
        <>
          <p>
            {job.store} · {job.run} · {job.count} 个灯具
          </p>
          <a href={image} target="_blank" rel="noreferrer">
            <img
              src={image}
              style={{ width: '100%', background: 'white' }}
              alt="天花综合方案预览，点击查看原图"
              onLoad={() => setReady(true)}
              onError={() => {
                setReady(false)
                report('预览加载失败，无法确认')
              }}
            />
          </a>
          <p>
            方案 {job.candidate?.slice(0, 12)} · 清单{' '}
            {job.version?.slice(0, 12)}
          </p>
          <p>
            确认后将写入当前项目，应用此方案，终审通过后发布 DXF 和
            PNG。请在五分钟内决定。
          </p>
          <button
            style={{
              background: '#165846',
              color: 'white',
              borderRadius: 7,
              padding: '9px 14px',
              marginRight: 16,
            }}
            disabled={!ready || busy}
            onClick={() => decide('approve')}
          >
            确认采用并出图
          </button>
          <button disabled={busy} onClick={() => decide('reject')}>
            拒绝方案
          </button>
          {error && <p role="alert">{error}</p>}
        </>
      )}
      {job.status === 'completed' && (
        <>
          <p>交付回执 SHA-256 · {job.receipt}</p>
          {files
            .filter((f) => [job.dxf, job.preview].includes(f.sha256))
            .map((f) => (
              <a
                style={{ marginRight: 15 }}
                key={f.id}
                href={
                  '/drawing/file' +
                  query +
                  '&download&id=' +
                  encodeURIComponent(f.id)
                }
              >
                下载 {f.format.toUpperCase()}
              </a>
            ))}
        </>
      )}
    </section>
  )
}

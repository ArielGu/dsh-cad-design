import { useEffect, useRef, useState } from 'react'
import { Board } from '@dsh/drawing-ui/Board'
import { names } from '@dsh/drawing-ui/names'
import { Review, TestRun } from './Actions'
import { Delivery } from './Delivery'
import { useDrawing } from './useDrawing'
import './panel.css'

declare const __PANEL_CSS__: string
type Task = { id: string; task: string; run: string; session: string }
type Catalog = { title: string; tasks: Task[] }
const labels: Record<string, string> = {
  read_input: '正在核对分析资料',
  view_plans: '正在查看完整图纸',
  add_json: '正在提交草稿',
  counters: '正在核对回执',
  agent_running: '视觉分析进行中',
}
const noop = () => {}
export function Workspace({
  session,
  open,
}: {
  session: string
  open: (id: string) => void
}) {
  const { stream, query, retry } = useDrawing(session)
  const [catalog, show] = useState<Catalog>()
  const [tab, change] = useState('工作流')
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const [collapsed, collapse] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const key = useRef<string>('')
  useEffect(
    () => () => {
      pending.current?.abort()
      key.current = ''
    },
    [],
  )
  function dismiss() {
    key.current = ''
    show(undefined)
    report('')
  }
  async function request(action: 'bind' | 'switch' | 'refresh', task?: Task) {
    if (pending.current) return
    const controller = (pending.current = new AbortController())
    lock(true)
    report('')
    try {
      const res = await fetch(
        '/drawing/' +
          action +
          query +
          (task ? '&task=' + encodeURIComponent(task.id) : ''),
        {
          method: 'POST',
          signal: controller.signal,
          headers: action === 'bind' ? { 'x-review-key': key.current } : {},
        },
      )
      if (!res.ok) throw Error()
      const result = await res.json()
      if (controller.signal.aborted) return
      if (action === 'refresh') {
        // The service emits changed snapshots via SSE. Never overwrite a newer event with this response.
        if (result.session !== session) throw Error()
        return
      }
      if (result.tasks) return show(result)
      if (!result.session || (task && task.session !== result.session))
        throw Error()
      dismiss()
      if (result.session !== session) open(result.session)
      else retry()
    } catch {
      if (controller.signal.aborted) return
      dismiss()
      report(
        action === 'refresh'
          ? '刷新失败，请核对连接状态。'
          : '连接失败，请核对审阅码和任务会话。',
      )
    } finally {
      pending.current = null
      lock(false)
    }
  }
  const data = stream.state === 'online' ? stream.data : undefined
  const run = data?.run
  const progress = data?.progress
  const job = data?.delivery
  return (
    <div className="drawingShell">
      <style>{'@scope (.drawingShell){' + __PANEL_CSS__ + '}'}</style>
      {error && <p role="alert">{error}</p>}
      {catalog ? (
        <section className="drawingCard">
          <strong>{catalog.title}</strong>
          {catalog.tasks.map((task) => (
            <button
              key={task.id}
              disabled={busy}
              aria-current={session === task.session}
              onClick={() => request(key.current ? 'bind' : 'switch', task)}
            >
              打开 · {task.task} / {task.run}
            </button>
          ))}
          <button disabled={busy} onClick={dismiss}>
            取消
          </button>
        </section>
      ) : stream.state === 'unbound' ? (
        <form
          className="drawingCard"
          data-session={session}
          onSubmit={(e) => {
            e.preventDefault()
            if (busy) return
            key.current = String(
              new FormData(e.currentTarget).get('key'),
            ).trim()
            e.currentTarget.reset()
            void request('bind')
          }}
        >
          <strong>当前会话尚未连接绘图项目</strong>
          <label>
            审阅码
            <input type="password" autoComplete="off" name="key" required />
          </label>
          <button disabled={busy} type="submit">
            连接绘图项目
          </button>
        </form>
      ) : !data ? (
        <section
          className="drawingCard"
          role="status"
          data-connection={stream.state}
        >
          {stream.state === 'replaced'
            ? '此会话已在其他窗口打开'
            : stream.state === 'offline'
              ? '连接中断，正在重连…'
              : '正在连接绘图工作区…'}
          {stream.state !== 'connecting' && (
            <button onClick={retry}>重新连接</button>
          )}
        </section>
      ) : (
        <div
          className="drawingPilot"
          data-session={session}
          data-project={data.project}
          data-version={run?.version}
          data-run={run?.id}
          data-revision={data.revision}
        >
          <div className="drawingBar">
            <span>{data.workspace || '绘图项目'} · 已连接</span>
            {data.workspace && (
              <button disabled={busy} onClick={() => request('switch')}>
                切换任务
              </button>
            )}
          </div>
          {progress && (
            <div role="status" className="drawingProgress">
              {names[progress.stage] || progress.stage} ·{' '}
              {labels[progress.checkpoint] || '绘图执行中'}
              {progress.elapsed != null && ' · ' + progress.elapsed + ' 秒'}
            </div>
          )}
          {job && (run || ['publishing', 'paused'].includes(job.status)) && (
            <Delivery
              key={[session, job.token, job.version, job.candidate].join('/')}
              job={job}
              query={query}
              files={run?.files}
              version={run?.version}
            />
          )}
          {!run ? (
            <p role="alert">清单或交接记录已变化，已暂停预览和下载</p>
          ) : (
            <>
              {data.testRun && (
                <TestRun
                  key={run.version}
                  query={query}
                  version={run.version}
                />
              )}
              {data.codex && (
                <Review query={query} run={run} job={data.review} />
              )}
              {collapsed ? (
                <button onClick={() => collapse(false)}>展开设计工作区</button>
              ) : (
                <Board
                  key={data.revision}
                  bound={run}
                  readOnly
                  catalog={{ tasks: [run.task], runs: [run], warnings: [] }}
                  selected={run}
                  tab={tab}
                  change={change}
                  pick={noop}
                  link={noop}
                  feedback={noop}
                  refresh={() => request('refresh')}
                  close={() => collapse(true)}
                  logs={
                    <p>
                      {data.workspace || '只读审阅'} · {run.id}
                      <br />
                      清单 SHA-256 · {run.version}
                    </p>
                  }
                  url={(id, download) =>
                    '/drawing/file' +
                    query +
                    '&id=' +
                    encodeURIComponent(id) +
                    (download ? '&download=1' : '')
                  }
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

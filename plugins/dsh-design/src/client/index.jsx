import React from 'react'
import { Board } from '@dsh/drawing-ui/Board'
export const inject = [
  'slots',
  'sidebarRightTabs',
  'sidebarRight',
  'sessions',
  'uiWorkspace',
]
const id = 'dsh-design-pilot'
const stages = [
  'prepare',
  'analyze',
  'design',
  'review',
  'approve',
  'apply',
  'final',
].map((_, i) => ({
  id: [
    'prepare_target_ceiling',
    'analyze_target_ceiling',
    'design_target_ceiling',
    'review_target_ceiling_design',
    'approve_target_ceiling_design',
    'apply_target_ceiling_layout',
    'review_final_ceiling_layout',
  ][i],
  status: i < 2 ? 'completed' : 'pending',
  human: i === 4,
  depends: [],
}))

function Review({ query, run, job }) {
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
            'x-request-id': active ? job.request : crypto.randomUUID(),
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
                failed: '复核失败',
                interrupted: '运行中断，未重放',
              }[job.status]}
          </div>
          <details>
            <summary>复核记录</summary>请求 {job.request}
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

function Workspace({ session, open }) {
  const [error, report] = React.useState('')
  async function bind(e) {
    e.preventDefault()
    const key = e.currentTarget.elements.key.value.trim()
    e.currentTarget.reset()
    try {
      const res = await fetch('/drawing/bind' + query, {
        method: 'POST',
        headers: { 'x-review-key': key },
      })
      if (!res.ok) throw Error()
      const saved = await res.json()
      if (saved.session !== session) open(saved.session)
      else retry()
    } catch {
      report('授权失败，请检查审阅码或会话')
    }
  }
  const [data, setData] = React.useState(null)
  const [attempt, retry] = React.useReducer((i) => i + 1, 0)
  const query = '?session=' + encodeURIComponent(session)
  React.useEffect(() => {
    const events = new EventSource('/drawing/events' + query)
    events.onmessage = (e) => {
      const next = JSON.parse(e.data)
      if (next.session === session) setData(next)
    }
    events.addEventListener('replaced', () => {
      events.close()
      setData(null)
    })
    events.onerror = () => setData(null)
    return () => {
      events.onmessage = events.onerror = null
      events.close()
    }
  }, [query, attempt])
  const [tab, change] = React.useState('工作流')
  if (__REVIEW__ && !data)
    return (
      <form data-session={session} onSubmit={bind}>
        <p>当前会话尚未连接只读图纸</p>
        <input
          type="password"
          autoComplete="off"
          aria-label="审阅码"
          name="key"
          required
        />
        <button type="submit">连接只读项目</button>
        <p>{error}</p>
      </form>
    )
  if (__REVIEW__ && !data.run)
    return <p role="alert">清单或交接记录已变化，已暂停预览和下载</p>
  if (!data)
    return (
      <button data-session={session} onClick={retry}>
        重新连接绘图样例
      </button>
    )
  const run = __REVIEW__
    ? data.run
    : {
        key: data.sample,
        id: 'sample--ceiling--r0001',
        task: '隔离样例 ' + data.sample,
        store: '演示店',
        status: 'running',
        drawing: 'ceiling_layout',
        stages,
        files: [
          {
            id: data.sample + '-picture',
            name: '样例平面.png',
            format: 'png',
            bytes: data.bytes,
            group: 'output',
            stage: stages[1].id,
            slot: 'target-design-primary-preview',
            path: 'sample.png',
            sha256: data.sha256,
          },
        ],
        block: {
          stage: stages[2].id,
          kind: 'business_validation_failure',
          code: 'PILOT_VALIDATION',
        },
      }

  const noop = () => {}
  return (
    <div
      className="drawingPilot"
      data-session={session}
      data-sample={data.sample}
      data-project={data.project}
      data-version={run.version}
      data-revision={data.revision}
      style={{ height: '100%', width: '100%', overflow: 'auto' }}
    >
      <style>
        {'@scope (.drawingPilot){:scope{--line:#e6e6e0;color:#363732}button{cursor:pointer;background:none;border:0;font:inherit;color:inherit}button:disabled{cursor:default;opacity:.5}header{display:flex;height:48px;align-items:center}svg{width:16px;height:16px}' +
          __PANEL_CSS__ +
          '}'}
      </style>
      {data.codex && <Review query={query} run={run} job={data.review} />}
      <Board
        key={data.revision}
        bound={__REVIEW__ ? run : undefined}
        readOnly
        catalog={{ tasks: [run.task], runs: [run], warnings: [] }}
        selected={run}
        tab={tab}
        change={change}
        pick={noop}
        link={noop}
        feedback={noop}
        refresh={async () => {
          const res = await fetch('/drawing/refresh' + query, {
            method: 'POST',
          })
          if (!res.ok) return setData(null)
          const next = await res.json()
          setData((old) =>
            old && next.session === session && next.revision >= old.revision
              ? next
              : old,
          )
        }}
        close={noop}
        logs={
          __REVIEW__ ? (
            <p>
              只读审阅 · {run.id}
              <br />
              清单 SHA-256 · {run.version}
            </p>
          ) : (
            '只读演示'
          )
        }
        url={(id, download) =>
          '/drawing/file' +
          query +
          '&id=' +
          encodeURIComponent(id) +
          (download ? '&download=1' : '')
        }
      />
    </div>
  )
}
export function apply(ctx) {
  function Panel({ sessionId }) {
    async function create() {
      const next = await ctx.sessions.create()
      ctx.uiWorkspace.openSession(next)
    }
    return (
      <>
        <button onClick={create}>
          {__REVIEW__ ? '新建审阅会话' : '新建隔离样例会话'}
        </button>
        <Workspace
          key={sessionId}
          session={sessionId}
          open={(id) => ctx.uiWorkspace.openSession(id)}
        />
      </>
    )
  }
  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id,
        kind: 'drawing',
        title: () => '绘图工作区',
        guide: [
          {
            id: 'drawing',
            order: 1,
            title: () => '绘图工作区',
            description: () => '阶段进度与成果预览',
            icon: () => <span>图</span>,
          },
        ],
      }),
    'drawing tab',
  )
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register({ name: 'sidebar.right.pane.tab', key: id }, Panel),
      ),
    'drawing body',
  )
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab.title', () =>
        ctx.slots.register(
          { name: 'sidebar.right.pane.tab.title', key: id },
          () => <span>设计审阅</span>,
        ),
      ),
    'drawing title',
  )
}

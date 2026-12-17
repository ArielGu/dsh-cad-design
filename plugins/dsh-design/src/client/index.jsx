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
                failed: '复核失败，请检查 Codex 登录与线程状态',
                interrupted: '运行中断，未重放',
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

function TestRun({ query, version }) {
  const [candidate, setCandidate] = React.useState('')
  const [status, setStatus] = React.useState('')
  async function run(action) {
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
      <button onClick={() => run('drawing_generate_candidate')}>
        生成测试候选
      </button>
      {candidate && (
        <>
          <button onClick={() => run('drawing_validate_candidate')}>
            校验测试候选
          </button>
          <button onClick={() => run('approve')}>确认此测试版本</button>
          <button onClick={() => run('drawing_apply_approved_candidate')}>
            应用测试候选
          </button>
        </>
      )}
      <output>{status}</output>
    </section>
  )
}
function Delivery({ job, query, files = [] }) {
  const [ready, setReady] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, report] = React.useState('')
  const url = '/drawing/confirmation' + query
  const image = url + '&request=' + job.token
  async function decide(action) {
    setBusy(true)
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'x-request-id': job.token,
          'x-input-version': job.version,
          'x-candidate': job.candidate,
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
              onError={() => report('预览加载失败，无法确认')}
            />
          </a>
          <p>
            方案 {job.candidate.slice(0, 12)} · 清单 {job.version.slice(0, 12)}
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
function Workspace({ session, open }) {
  const [catalog, setCatalog] = React.useState()
  const [busy, setBusy] = React.useState(false)
  async function choose(task) {
    setBusy(true)
    try {
      const id = session
      const result = await fetch(
        '/drawing/bind?session=' + encodeURIComponent(id) + '&task=' + task.id,
        { method: 'POST', headers: { 'x-review-key': catalog.key } },
      )
      if (!result.ok) throw Error()
      const saved = await result.json()
      setCatalog(null)
      if (saved.session !== session) open(saved.session)
      else retry()
    } catch {
      report('连接失败，请核对项目会话或重新授权')
    } finally {
      setBusy(false)
    }
  }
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
      if (saved.tasks) return setCatalog({ ...saved, key })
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
  if (__REVIEW__ && catalog)
    return (
      <section>
        <h3>{catalog.title}</h3>
        {catalog.tasks.map((task) => (
          <p key={task.id}>
            <button disabled={busy} onClick={() => choose(task)}>
              打开 · {task.task} / {task.run}
            </button>
          </p>
        ))}
        <button disabled={busy} onClick={() => setCatalog(null)}>
          取消
        </button>
        <p>{error}</p>
      </section>
    )
  if (__REVIEW__ && !data)
    return (
      <form data-session={session} onSubmit={bind}>
        <p>当前会话尚未连接绘图项目</p>
        <input
          type="password"
          autoComplete="off"
          aria-label="审阅码"
          name="key"
          required
        />
        <button type="submit">连接绘图项目</button>
        <p>{error}</p>
      </form>
    )
  if (
    __REVIEW__ &&
    !data.run &&
    data.delivery &&
    ['publishing', 'paused'].includes(data.delivery.status)
  )
    return <Delivery job={data.delivery} query={query} />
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
      {data.progress && (
        <p role="status">
          {{
            read_input: '正在核对分析资料',
            view_plans: '正在查看完整图纸',
            add_json: '正在提交草稿',
            counters: '正在核对回执',
            agent_running: '视觉分析进行中',
          }[data.progress.checkpoint] || '绘图执行中'}{' '}
          {data.progress.elapsed != null &&
            ' · ' + data.progress.elapsed + ' 秒'}
        </p>
      )}
      {data.delivery && (
        <Delivery
          job={data.delivery}
          key={data.delivery.token || session}
          query={query}
          files={run.files}
        />
      )}
      {data.testRun && (
        <TestRun
          key={session + run.version}
          query={query}
          version={run.version}
        />
      )}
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
              {data.workspace || '只读审阅'} · {run.id}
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

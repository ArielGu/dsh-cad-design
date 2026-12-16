import { Board } from '@dsh/drawing-ui/Board'
import { runTitle } from '@dsh/drawing-ui/names'
import { matchRun, type Run } from '@dsh/shared/types/workflow'
import { useState, useEffect, useRef } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import {
  PanelLeft,
  PanelRight,
  ArrowUp,
  ChevronDown,
  Check,
  X,
  Square,
  FolderOpen,
  Box,
  ScanLine,
  ClipboardCheck,
  ArrowUpRight,
  SlidersHorizontal,
  Layers3,
  Terminal,
  LoaderCircle,
} from 'lucide-react'
import type { DshClient, Project, Action } from '@dsh/shared/contracts/client'
import { engineOf, type Engine, type Chat } from '@dsh/shared/types/workspace'
import { useWorkspace } from './stores/workspace'
import { Pavilion } from './components/Pavilion'
import { Sidebar } from './features/sidebar/Sidebar'
import { Messages, RequestCard } from './features/chat/Messages'
const suggestions = [
  [
    Box,
    '生成天花布置图',
    '请根据当前门店的平面图生成天花布置图。先检查输入和上游成果，列出缺少的文件。',
  ],
  [
    ScanLine,
    '分析空间布局',
    '请分析当前门店的空间布局，识别主要功能区和动线。',
  ],
  [
    ClipboardCheck,
    '校核设计方案',
    '请审查当前设计方案，列出需要确认的设计问题和修改建议。',
  ],
] as const
const levels: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最大',
  ultra: '极高',
  minimal: '最小',
}
const label = (id: string) =>
  id
    .replace(/^gpt-/, 'GPT-')
    .replace(
      /-(sol|terra|luna)$/i,
      (_, n) => ' ' + n[0].toUpperCase() + n.slice(1),
    )
export function App({ client }: { client: DshClient }) {
  const [projects, setProjects] = useState<Project[]>([]),
    [project, choose] = useState(''),
    [id, select] = useState('')
  const { snapshot: s, offline, receive, lost } = useWorkspace()
  const [mobile, small] = useState(innerWidth <= 800)
  useEffect(() => {
    const resize = () => small(innerWidth <= 800)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const [left, side] = useState(!mobile),
    [right, inspect] = useState(innerWidth >= 1180)
  const [tab, tabTo] = useState('工作流'),
    [picked, pick] = useState(''),
    [binding, setBinding] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ key: string; version: string }>()
  const [engine, setEngine] = useState<Engine>('codex')
  const [material, attach] = useState<{ key: string; version: string }>()
  const analysis = (id ? engineOf(id) : engine) === 'harness'
  const bindKey = (thread: string) => 'dsh.run.' + project + '.' + thread
  const runs = s?.catalog?.runs ?? []
  const saved = analysis
    ? null
    : (binding ?? (id ? localStorage.getItem(bindKey(id)) : null))
  const inferred =
    !analysis && saved === null
      ? matchRun(
          runs,
          s?.chats
            .find((c) => c.id === id)
            ?.messages?.flatMap((m) => [m.text, m.details ?? '']) ?? [],
        )
      : undefined
  const bound = runs.find((r) => r.key === saved) ?? inferred
  const selected = runs.find((r) => r.key === picked) ?? bound ?? runs[0]
  function link(value: string) {
    setBinding(value)
    if (id) localStorage.setItem(bindKey(id), value)
    if (draft && value !== draft.key) {
      edit('')
      setDraft(undefined)
    }
  }
  function feedback(text: string, r: Run) {
    link(r.key)
    setDraft({ key: r.key, version: r.version })
    edit(text)
    if (innerWidth <= 930) inspect(false)
    requestAnimationFrame(() => input.current?.focus())
  }
  const [dialog, show] = useState(''),
    [rename, setRename] = useState<Chat>(),
    [title, setTitle] = useState('')
  const [text, edit] = useState(''),
    [model, setModel] = useState(''),
    [level, setLevel] = useState(''),
    [busy, setBusy] = useState(''),
    [error, fail] = useState(''),
    [login, setLogin] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const current = projects.find((p) => p.id === project),
    chat = s?.chats.find((c) => c.id === id)
  const option = analysis
    ? s?.analysis?.available
      ? { id: s.analysis.model, efforts: ['default'], defaultEffort: 'default' }
      : undefined
    : (s?.models.find((m) => m.id === model) ?? s?.models[0])
  const effort = option?.efforts.includes(level) ? level : option?.defaultEffort
  const connected =
    !offline && (analysis ? !!s?.analysis?.available : s?.status === 'ready')
  const key = 'dsh.thread.' + project
  const setChat = (next: string) => {
    setEngine(next ? engineOf(next) : 'codex')
    attach(undefined)
    setBinding(null)
    pick('')
    setDraft(undefined)
    select(next)
    sessionStorage.setItem(key, next)
    edit('')
    fail('')
    if (innerWidth < 801) side(false)
  }
  const fresh = () => {
    if (busy) return
    setChat('')
    setModel('')
    setLevel('')
    tabTo('工作流')
    if (innerWidth <= 930) inspect(false)
    show('')
    input.current?.focus()
  }
  const run = async (a: Action) => {
    try {
      fail('')
      return await client.execute(project, a)
    } catch (e) {
      fail((e as Error).message)
    }
  }
  async function open(next: string) {
    if (busy) return
    setBusy('open')
    const r = await run({ type: 'open', id: next })
    if (r) {
      setChat(next)
      const c = useWorkspace
        .getState()
        .snapshot?.chats.find((c) => c.id === next)
      setModel(c?.model ?? '')
      setLevel(c?.effort ?? '')
    }
    setBusy('')
  }
  useEffect(() => {
    client
      .projects()
      .then((list) => {
        setProjects(list)
        choose(
          list.find((p) => p.id === localStorage.getItem('dsh.project'))?.id ??
            list[0].id,
        )
      })
      .catch((e) => fail(e.message))
  }, [client])
  useEffect(() => {
    if (!project) return
    let restore = sessionStorage.getItem(key)
    receive()
    localStorage.setItem('dsh.project', project)
    return client.subscribe(
      project,
      (snapshot) => {
        receive(snapshot)
        if (
          restore &&
          (engineOf(restore) === 'harness'
            ? !!snapshot.analysis
            : snapshot.status === 'ready') &&
          sessionStorage.getItem(key) === restore
        ) {
          const prev = restore
          restore = null
          if (snapshot.chats.some((c) => c.id === prev)) void open(prev)
        }
      },
      lost,
    )
  }, [project, client])
  useEffect(() => {
    if (chat?.model && !analysis) {
      setModel(chat.model)
      setLevel(chat.effort ?? '')
    }
  }, [chat?.id, chat?.model])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') show('')
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        fresh()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  useEffect(() => {
    const el = input.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = Math.min(175, el.scrollHeight) + 'px'
    }
  }, [text, id])
  const send = async () => {
    if (!text.trim() || !connected || !option || !effort || busy || chat?.turn)
      return
    if (
      (saved && !bound) ||
      bound?.issue ||
      (draft && draft.version !== bound?.version)
    ) {
      fail('关联的运行或版本已变化，请解除关联后重新核对。')
      return
    }
    setBusy('send')
    const r = await run({
      type: 'send',
      engine: analysis ? 'harness' : 'codex',
      material: analysis ? material : undefined,
      run: bound ? { key: bound.key, version: bound.version } : undefined,
      id: id || undefined,
      text,
      model: option.id,
      effort,
    })
    if (r?.id) {
      if (!analysis && (bound || saved === ''))
        localStorage.setItem(bindKey(r.id), bound?.key ?? '')
      setChat(r.id)
      requestAnimationFrame(() => input.current?.focus())
    }
    setBusy('')
  }
  const source = chat?.sourceRun
  const suggestion = chat?.messages?.at(-1)
  const target =
    source &&
    runs.find(
      (r) => r.key === source.key && r.version === source.version && !r.issue,
    )
  const recipients = target
    ? s?.chats.filter((c) => {
        if (engineOf(c.id) !== 'codex' || c.turn) return false
        const saved = localStorage.getItem(bindKey(c.id))
        return saved === null
          ? matchRun(runs, c.messages?.map((m) => m.text) ?? [])?.key ===
              target.key
          : saved === target.key
      })
    : []
  async function draftSuggestion(thread: string) {
    if (!target || suggestion?.kind !== 'assistant' || busy) return
    setBusy('open')
    try {
      if (await run({ type: 'open', id: thread })) {
        setChat(thread)
        // Keep the version used for the analysis, even across an async thread switch.
        setBinding(target.key)
        setDraft({ key: target.key, version: target.version })
        edit(
          '请复核以下分析建议，仅讨论可行性，暂不修改或确认图纸。\n' +
            suggestion.text,
        )
        requestAnimationFrame(() => input.current?.focus())
      }
    } finally {
      setBusy('')
    }
  }
  const pending =
    s?.pending.find((p) => p.thread === id) ??
    s?.pending.find(
      (p) => engineOf(p.thread) === (analysis ? 'harness' : 'codex'),
    )
  const status = offline
    ? '正在重连'
    : analysis
      ? connected
        ? 'Harness · 只读分析'
        : 'Harness 不可用'
      : connected
        ? 'Codex 已连接'
        : s?.status === 'login'
          ? '等待登录'
          : s?.status === 'error'
            ? '连接失败'
            : '连接 Codex…'
  const sidebar = (
    <Sidebar
      data={s}
      project={current?.name || '项目'}
      id={id}
      onNew={fresh}
      viewRun={(value) => {
        attach(undefined)
        pick(value)
        tabTo('工作流')
        inspect(true)
        if (mobile) side(false)
      }}
      collapse={() => side(false)}
      settings={() => show('设置')}
      select={() => show('选择项目')}
      open={open}
      rename={(c) => {
        setRename(c)
        setTitle(c.title)
        show('重命名会话')
      }}
      more={() => run({ type: 'history' })}
    />
  )
  const composer = (
    <div className="composer">
      {((!id && s?.analysis?.available) || analysis) && (
        <div className="enginePicker">
          {id ? (
            <strong>只读分析</strong>
          ) : (
            <select
              aria-label="会话引擎"
              value={engine}
              disabled={!!busy}
              onChange={(e) => {
                edit('')
                setEngine(e.target.value as Engine)
                setBinding(null)
                attach(undefined)
                if (draft) {
                  edit('')
                  setDraft(undefined)
                }
              }}
            >
              <option value="codex">Codex · 设计</option>
              <option value="harness">Harness · 只读分析</option>
            </select>
          )}
          {analysis && selected && (
            <label>
              <input
                type="checkbox"
                checked={!!material}
                onChange={(e) =>
                  attach(
                    e.target.checked
                      ? { key: selected.key, version: selected.version }
                      : undefined,
                  )
                }
              />
              附上阶段摘要 · {runTitle(selected)}
            </label>
          )}
        </div>
      )}
      {analysis &&
        source &&
        !chat?.turn &&
        suggestion?.kind === 'assistant' && (
          <div className="enginePicker">
            {!target ? (
              '摘要版本已变化，请重新分析'
            ) : !recipients?.length ? (
              '先将 Codex 会话关联到该运行，再带回建议'
            ) : (
              <select
                aria-label="带回 Codex 草稿"
                disabled={!!busy}
                value=""
                onChange={(e) => void draftSuggestion(e.target.value)}
              >
                <option value="" disabled>
                  带回 Codex 草稿 · 不自动发送
                </option>
                {recipients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      {(bound || saved) && (
        <div className="context">
          <button
            onClick={() => {
              pick(bound?.key ?? '')
              tabTo('工作流')
              inspect(true)
            }}
          >
            关联 · {bound ? runTitle(bound) : '运行不可用'}
          </button>
          <button title="解除关联" onClick={() => link('')}>
            <X />
          </button>
        </div>
      )}
      <textarea
        ref={input}
        aria-label="设计要求"
        disabled={busy === 'send'}
        value={text}
        onChange={(e) => edit(e.target.value)}
        placeholder={
          analysis
            ? '输入待分析的内容，勿粘贴敏感信息…'
            : '描述你的设计需求，或提出一个问题…'
        }
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void send()
          }
        }}
      />
      <div className="toolbar">
        <button
          className="add"
          title="选择项目"
          aria-label="选择项目"
          onClick={() => show('选择项目')}
        >
          <FolderOpen />
        </button>
        {analysis ? (
          <small>
            {s?.analysis?.provider} · {option?.id ?? '未连接'} · 独立用量
          </small>
        ) : (
          <>
            <label>
              <span>{option ? label(option.id) : '选择模型'}</span>
              <ChevronDown />
              <select
                aria-label="模型"
                value={option?.id ?? ''}
                onChange={(e) => {
                  setModel(e.target.value)
                  setLevel('')
                }}
              >
                {s?.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {label(m.id)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <SlidersHorizontal />
              <span>{levels[effort ?? ''] || effort || '推理强度'}</span>
              <ChevronDown />
              <select
                aria-label="推理强度"
                value={effort ?? ''}
                onChange={(e) => setLevel(e.target.value)}
              >
                {option?.efforts.map((e) => (
                  <option value={e} key={e}>
                    {levels[e] || e}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {chat?.turn ? (
          <button
            className="send"
            title="停止执行"
            onClick={() => run({ type: 'stop', id, turn: chat.turn! })}
          >
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button
            className="send"
            title="发送"
            aria-label="发送"
            disabled={!text.trim() || !connected || !!busy}
            onClick={send}
          >
            {busy === 'send' ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        )}
      </div>
    </div>
  )
  return (
    <div className="root">
      {left && mobile && (
        <div className="drawer">
          <div onClick={() => side(false)} />
          {sidebar}
        </div>
      )}
      <Group orientation="horizontal">
        {left && !mobile && (
          <>
            <Panel
              defaultSize={258}
              minSize={210}
              maxSize={350}
              groupResizeBehavior="preserve-pixel-size"
            >
              {sidebar}
            </Panel>
            <Separator className="split" />
          </>
        )}
        <Panel minSize={300}>
          <main>
            <header>
              {(!left || mobile) && (
                <button title="打开侧栏" onClick={() => side(true)}>
                  <PanelLeft />
                </button>
              )}
              <span>{chat?.title || '新会话'}</span>
              {busy === 'open' && <LoaderCircle className="spin" />}
              <button className="status" onClick={() => show('设置')}>
                <i className={connected ? 'green' : ''} />
                {status}
              </button>
              <div className="divider" />
              <button
                title="设计工作区"
                className="boardOpen"
                onClick={() => {
                  tabTo('工作流')
                  inspect(!right || tab !== '工作流')
                }}
              >
                <Layers3 />
                工作流
              </button>
              <button
                title="执行详情"
                className={right && tab === '执行详情' ? 'selected' : ''}
                onClick={() => {
                  inspect(!right || tab !== '执行详情')
                  tabTo('执行详情')
                }}
              >
                <PanelRight />
              </button>
            </header>
            {!analysis && s?.status === 'login' && (
              <div className="notice">
                <button
                  onClick={async () => {
                    const r = await run({ type: 'login' })
                    if (r?.url) setLogin(r.url)
                  }}
                >
                  使用 ChatGPT 登录
                </button>
                {login && (
                  <a target="_blank" rel="noreferrer" href={login}>
                    打开授权页 ↗
                  </a>
                )}
              </div>
            )}
            {(offline || (!analysis && s?.status === 'error')) && (
              <div className="notice">
                {offline ? '本机服务连接中断' : s?.error}
                <button
                  onClick={() =>
                    offline ? location.reload() : run({ type: 'retry' })
                  }
                >
                  重新连接
                </button>
              </div>
            )}
            {chat ? (
              <Messages chat={chat} key={chat.id} />
            ) : (
              <section className="home">
                <div className="intro">
                  <Pavilion />
                  <h1>{analysis ? '需要分析什么？' : '今天想设计什么？'}</h1>
                  <p>
                    {analysis
                      ? '只发送输入和勾选的阶段摘要，不修改图纸或推进流程'
                      : '从一张图纸开始，和 AI 一起完成门店设计'}
                  </p>
                  {composer}
                  <div className="suggestions">
                    {!analysis &&
                      suggestions.map(([Icon, name, prompt]) => (
                        <button
                          key={name}
                          onClick={() => {
                            edit(prompt)
                            input.current?.focus()
                          }}
                        >
                          <Icon />
                          {name}
                        </button>
                      ))}
                  </div>
                </div>
              </section>
            )}
            {chat && <div className="dock">{composer}</div>}
            {pending && (
              <div className="pending">
                <small>
                  {s?.chats.find((c) => c.id === pending.thread)?.title ??
                    '专业任务'}
                </small>
                <RequestCard key={pending.id} card={pending} run={run} />
              </div>
            )}
            {error && (
              <div className="toast">
                {error}
                <button onClick={() => fail('')}>
                  <X />
                </button>
              </div>
            )}
          </main>
        </Panel>
        {right && (
          <>
            <Separator className="split" />
            <Panel
              minSize={315}
              defaultSize={378}
              maxSize="72%"
              className="detailsPanel"
            >
              <Board
                readOnly={analysis}
                key={project + '-' + id}
                catalog={s?.catalog}
                selected={selected}
                bound={bound}
                tab={tab}
                change={tabTo}
                pick={(value) => {
                  attach(undefined)
                  pick(value)
                }}
                link={link}
                refresh={() => void run({ type: 'refresh' })}
                close={() => inspect(false)}
                url={(file, download) =>
                  client.artifactUrl(project, file, download)
                }
                feedback={feedback}
                logs={
                  <section className="inspector">
                    <div>
                      <b>{current?.name}</b>
                      <p>{current?.path}</p>
                      <p>
                        {chat?.turn
                          ? '执行中'
                          : chat
                            ? '本轮已结束'
                            : '等待开始'}
                      </p>
                      {chat?.messages?.some((m) => m.kind === 'tool') ? (
                        chat.messages
                          .filter((m) => m.kind === 'tool')
                          .map((m) => (
                            <details key={m.id}>
                              <summary>
                                <Terminal />
                                {m.text}
                              </summary>
                              <pre>
                                {m.status}
                                {'\n'}
                                {m.details}
                              </pre>
                            </details>
                          ))
                      ) : (
                        <div className="hint">
                          命令和 Agent 调用会显示在这里
                        </div>
                      )}
                    </div>
                  </section>
                }
              />
            </Panel>
          </>
        )}
      </Group>
      {dialog && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) show('')
          }}
        >
          <div role="dialog" className="modal">
            <header>
              {dialog}
              <button title="关闭" onClick={() => show('')}>
                <X />
              </button>
            </header>
            {dialog === '选择项目' ? (
              projects.map((p) => (
                <button
                  key={p.id}
                  className="pick"
                  disabled={!!busy}
                  onClick={() => {
                    if (project !== p.id) {
                      fresh()
                      choose(p.id)
                    }
                    show('')
                  }}
                >
                  <FolderOpen />
                  <div>
                    {p.name}
                    <p>{p.path}</p>
                  </div>
                  {project === p.id && <Check />}
                </button>
              ))
            ) : dialog === '设置' ? (
              <>
                {!s?.analysis && <p>Harness · 未启用只读分析</p>}
                {s?.analysis && (
                  <p>
                    Harness ·{' '}
                    {s.analysis.available
                      ? s.analysis.provider +
                        ' / ' +
                        s.analysis.model +
                        ' · 独立用量'
                      : s.analysis.error}
                  </p>
                )}
                <p>Codex · {s?.account?.email ?? s?.status}</p>
                <p>
                  {s?.account?.plan}{' '}
                  {s?.account?.remaining != null
                    ? ' · 当前额度剩余 ' + s.account.remaining + '%'
                    : ''}
                </p>
                <button className="pick" onClick={() => show('选择项目')}>
                  <Layers3 />
                  {current?.name}
                  <ArrowUpRight />
                </button>
              </>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (
                    rename &&
                    (await run({ type: 'rename', id: rename.id, title }))
                  )
                    show('')
                }}
              >
                <input
                  autoFocus
                  value={title}
                  maxLength={100}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <button className="primary" disabled={!title.trim()}>
                  保存
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

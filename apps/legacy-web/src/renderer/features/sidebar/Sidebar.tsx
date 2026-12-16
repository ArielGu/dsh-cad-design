import { title } from '@dsh/drawing-ui/names'
import {
  ChevronDown,
  ChevronsUpDown,
  Search,
  SquarePen,
  Settings2,
  FolderClosed,
  MessageSquare,
  PanelLeft,
  Ellipsis,
  FlaskConical,
  Layers3,
} from 'lucide-react'
import { useState } from 'react'
import type { Chat, Snapshot } from '@dsh/shared/types/workspace'
export function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <path d="M2 10 18 1l16 9-16 9Z" fill="#ed7035" />
        <path
          d="M2 14l16 9 16-9v6l-16 9-16-9ZM2 24l16 9 16-9v3l-16 9-16-9Z"
          fill="#292925"
        />
      </svg>
      DSH <span>AI Design</span>
    </div>
  )
}
type Props = {
  data?: Snapshot
  project: string
  id: string
  onNew: () => void
  collapse: () => void
  settings: () => void
  select: () => void
  open: (id: string) => void
  rename: (c: Chat) => void
  more: () => void
  viewRun: (key: string) => void
}
export function Sidebar(p: Props) {
  const [tree, setTree] = useState(false)
  const [search, set] = useState<string | null>(null),
    [expanded, toggle] = useState(false)
  const all = [...(p.data?.chats ?? [])]
    .sort((a, b) => b.updated - a.updated)
    .filter(
      (c) => !search || c.title.toLowerCase().includes(search.toLowerCase()),
    )
  const test = (c: Chat) =>
    /D(?:SH|HS).{0,18}(联调|测试|integration|_OK)|REVIEW_OK|spawn_agent/i.test(
      c.title,
    )
  const chats = all.filter((c) => !test(c)),
    tests = all.filter(test)
  const row = (c: Chat) => (
    <div key={c.id} className={'row ' + (p.id === c.id ? 'selected' : '')}>
      <button title={c.title} onClick={() => p.open(c.id)}>
        {c.turn ? <i /> : <MessageSquare />}
        <span>
          {c.engine === 'harness' ? '分析 · ' : ''}
          {c.title}
        </span>
      </button>
      <button title="重命名" onClick={() => p.rename(c)}>
        <Ellipsis />
      </button>
    </div>
  )
  const acc = p.data?.account
  return (
    <aside>
      <div className="brandrow">
        <Brand />
        <button title="收起侧栏" onClick={p.collapse}>
          <PanelLeft />
        </button>
      </div>
      <button className="new" onClick={p.onNew}>
        <SquarePen />
        新建会话<kbd>⌘ K</kbd>
      </button>
      <button
        className="search"
        onClick={() => set(search === null ? '' : null)}
      >
        <Search />
        搜索会话
      </button>
      {search !== null && (
        <input
          placeholder="搜索已加载的会话"
          autoFocus
          value={search}
          onChange={(e) => set(e.target.value)}
        />
      )}
      <div className="sidehead">当前项目</div>
      <button className="project" title={p.project} onClick={p.select}>
        <FolderClosed />
        <span>{p.project}</span>
        <ChevronsUpDown />
      </button>
      {!!p.data?.catalog?.tasks.length && (
        <>
          <button
            className="taskTreeToggle"
            onClick={() => setTree(!tree)}
            aria-expanded={tree}
          >
            <Layers3 />
            绘图任务<small>{p.data.catalog.tasks.length}</small>
            <ChevronDown />
          </button>
          {tree && (
            <div className="taskTree">
              {p.data.catalog.tasks.map((task) => (
                <div key={task}>
                  <strong>{task}</strong>
                  {p.data?.catalog?.runs
                    .filter((r) => r.task === task)
                    .map((r) => (
                      <button
                        key={r.key}
                        title={r.id}
                        onClick={() => p.viewRun(r.key)}
                      >
                        <span>
                          {r.store} · {title(r.drawing)}
                        </span>
                        <small>{r.id.split('--').at(-1)}</small>
                      </button>
                    ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <div className="sidehead">近期会话</div>
      <div className="recent">
        {chats.map(row)}
        {!chats.length && (
          <div className="hint">
            {!p.data || p.data.status === 'starting'
              ? '正在连接…'
              : search
                ? '没有匹配的会话'
                : '暂无设计会话'}
          </div>
        )}
        {!!tests.length && (
          <>
            <button className="test" onClick={() => toggle(!expanded)}>
              <FlaskConical />
              联调记录 · {tests.length}
              <ChevronDown />
            </button>
            {(expanded || search) && tests.map(row)}
          </>
        )}
        {p.data?.more && (
          <button className="test" onClick={p.more}>
            加载更多
          </button>
        )}
      </div>
      <button className="account" onClick={p.settings}>
        <b>{acc?.email.slice(0, 2).toUpperCase() || 'D'}</b>
        <div>
          <span>{acc?.email.split('@')[0] || '账号设置'}</span>
          <small>{acc ? 'ChatGPT · ' + acc.plan : 'Codex'}</small>
        </div>
        <Settings2 />
      </button>
    </aside>
  )
}

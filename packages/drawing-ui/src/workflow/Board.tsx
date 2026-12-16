import { useState, type ReactNode } from 'react'
import {
  ChevronDown,
  RefreshCw,
  X,
  Link2,
  Unlink,
  Check,
  ChevronRight,
  FolderOpen,
  FileText,
  Download,
  Image,
  Search,
  Hand,
  AlertCircle,
} from 'lucide-react'
import {
  focusStage,
  type Catalog,
  type Run,
  type DrawingFile,
} from '@dsh/shared/types/workflow'
import { picture, runTitle, title, size } from './names'
import { Viewer } from '../preview/Viewer'
import './board.css'
type Props = {
  readOnly?: boolean
  catalog?: Catalog
  selected?: Run
  bound?: Run
  tab: string
  change: (tab: string) => void
  pick: (key: string) => void
  link: (key: string) => void
  refresh: () => void
  close: () => void
  url: (id: string, download?: boolean) => string
  feedback: (text: string, run: Run) => void
  logs: ReactNode
}
export function Board(p: Props) {
  const r = p.selected
  const [spinning, spin] = useState(false)
  return (
    <section className="board">
      <header>
        <FolderOpen />
        设计工作区
        <button
          className={spinning ? 'spin' : ''}
          title="刷新工作流"
          onClick={() => {
            spin(true)
            p.refresh()
            setTimeout(() => spin(false), 650)
          }}
        >
          <RefreshCw />
        </button>
        <button title="关闭工作区" onClick={p.close}>
          <X />
        </button>
      </header>
      <nav>
        {['工作流', '图纸预览', '成果', '执行详情'].map((t) => (
          <button
            key={t}
            className={p.tab === t ? 'on' : ''}
            onClick={() => p.change(t)}
          >
            {t}
            {t === '成果' && !!r?.files.length && (
              <small>{r.files.filter((f) => f.group !== 'input').length}</small>
            )}
          </button>
        ))}
      </nav>
      {p.tab === '执行详情' ? (
        p.logs
      ) : (
        <div className="boardBody">
          {p.catalog?.warnings.map((w) => (
            <div className="issue" key={w}>
              {w}
            </div>
          ))}
          {!r ? (
            <div className="nodata">
              {p.catalog?.tasks.join(' 、')}
              {p.catalog ? '暂无已登记的绘图运行' : '读取任务中…'}
            </div>
          ) : (
            <>
              <label className="runPick">
                <small>任务 · {r.task}</small>
                <strong>{runTitle(r)}</strong>
                <ChevronDown />
                <select
                  aria-label="选择任务和运行"
                  value={r.key}
                  onChange={(e) => p.pick(e.target.value)}
                >
                  {p.catalog?.tasks.map((task) => (
                    <optgroup key={task} label={task}>
                      {p.catalog?.runs
                        .filter((a) => a.task === task)
                        .map((a) => (
                          <option value={a.key} key={a.key}>
                            {runTitle(a)}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <div className="association">
                <span title={r.id}>
                  {p.bound?.key === r.key ? '已关联当前会话' : '仅查看'}
                </span>
                <button
                  disabled={p.readOnly || !!r.issue}
                  onClick={() => p.link(p.bound?.key === r.key ? '' : r.key)}
                >
                  {p.bound?.key === r.key ? (
                    <>
                      <Unlink />
                      解除关联
                    </>
                  ) : (
                    <>
                      <Link2 />
                      关联当前会话
                    </>
                  )}
                </button>
              </div>
              {r.issue ? (
                <div className="issue">{r.issue}</div>
              ) : (
                <Contents key={r.key} {...p} r={r} />
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
function Contents({
  r,
  tab,
  change,
  url,
  feedback,
  readOnly,
}: Props & { r: Run }) {
  const [selected, choose] = useState(''),
    [filter, setFilter] = useState(''),
    [query, setQuery] = useState('')
  const done = r.stages.filter(
    (s) => s.status === 'completed' && !s.issue,
  ).length
  const focus = focusStage(r)
  const images = r.files.filter(picture)
  const latest = images.filter((i) => !i.issue).at(-1)
  const f = r.files.find((i) => i.id === selected) ?? latest ?? r.files[0]
  const view = (id: string) => {
    choose(id)
    change('图纸预览')
  }
  const visible = r.files.filter(
    (i) =>
      (!filter || i.stage === filter) &&
      [i.slot, i.name, title(i.slot), i.format]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const ready =
    !readOnly &&
    !r.block &&
    focus?.human &&
    !focus.issue &&
    !r.stages.some((s) => s.issue) &&
    focus.depends.every((id) =>
      r.stages.some((s) => s.id === id && s.status === 'completed'),
    ) &&
    ['pending', 'waiting_review', 'awaiting_review', 'running'].includes(
      focus.status,
    )
  if (tab === '图纸预览')
    return !f ? (
      <div className="nodata">暂无可预览的文件</div>
    ) : (
      <>
        <Viewer key={f.id} file={f} url={url} />
        <div className="thumbs">
          {images.map((i) => (
            <button
              key={i.id}
              className={i === f ? 'active' : ''}
              onClick={() => view(i.id)}
            >
              <img src={url(i.id)} alt="" />
              {title(i.slot)}
            </button>
          ))}
        </div>
        <button
          className="feedback"
          disabled={readOnly || !!f.issue}
          onClick={() =>
            feedback(
              '请核对「' +
                title(f.slot) +
                '」（' +
                f.name +
                '，SHA-256 ' +
                f.sha256 +
                '），我的修改意见是：',
              r,
            )
          }
        >
          提出修改意见
        </button>
      </>
    )
  if (tab === '成果')
    return (
      <>
        <div className="filter">
          <Search size={15} />
          <input
            placeholder="搜索成果、文件名或格式"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {filter && (
          <button onClick={() => setFilter('')}>
            {title(filter)} <X />
          </button>
        )}
        {!visible.length && <div className="nodata">暂无匹配的文件</div>}
        {(['final', 'output', 'input'] as const).map((group) => {
          const list = visible.filter((i) => i.group === group)
          return (
            list.length > 0 && (
              <div className="filegroup" key={group}>
                <h4>
                  {
                    {
                      input: '输入图纸',
                      output: '阶段成果',
                      final: '最终成果',
                    }[group]
                  }{' '}
                  · {list.length}
                </h4>
                {list.map((i) => (
                  <FileRow key={i.id} file={i} view={view} url={url} />
                ))}
              </div>
            )
          )
        })}
      </>
    )
  return (
    <>
      <div className="progressTitle">
        <strong>
          {r.block
            ? '流程受阻'
            : focus?.issue
              ? '交接异常'
              : ready
                ? '等待人工确认'
                : title(r.status)}
        </strong>
        <span>
          {r.packVersion && '锁定 v' + r.packVersion + ' · '}
          {r.stages.length
            ? done + ' / ' + r.stages.length + ' 已完成'
            : '尚未规划阶段'}
        </span>
      </div>
      <div className="segments">
        {r.stages.map((s) => (
          <span
            key={s.id}
            className={
              s.issue || s.id === r.block?.stage
                ? 'problem'
                : s.status === 'completed'
                  ? 'done'
                  : s === focus
                    ? 'next'
                    : ''
            }
          />
        ))}
      </div>
      {r.block && (
        <div role="status" className="issue workflowBlock">
          <strong>{title(r.block.stage)} · 最近阻塞记录</strong>
          {r.block.code === 'PINNED_DOMAIN_PACK_CONTENT_MISMATCH' && (
            <div>执行时绘图包与任务锁定的内容不一致</div>
          )}
          {r.block.kind === 'business_validation_failure' && (
            <div>设计未通过业务校验，需先解决阻塞项</div>
          )}
          <code>{r.block.code}</code>
        </div>
      )}
      {ready && (
        <div className="review">
          待审核 · {title(focus.id)}
          <button
            onClick={() =>
              feedback(
                '我确认当前清单版本对应的「' +
                  title(focus.id) +
                  '」候选。请先核对审核对象及版本，一致后由编排者登记此阶段的确认。',
                r,
              )
            }
          >
            草拟确认回复
          </button>
        </div>
      )}
      <div className="stages">
        {r.stages.map((s, index) => {
          const count = r.files.filter((i) => i.stage === s.id).length
          return (
            <button
              key={s.id}
              title={s.id}
              disabled={!count}
              onClick={() => {
                setQuery('')
                setFilter(s.id)
                change('成果')
              }}
              className={
                'stage ' +
                (s.issue || s.id === r.block?.stage
                  ? 'problem'
                  : s.status === 'completed'
                    ? 'done'
                    : s === focus
                      ? 'next'
                      : '')
              }
            >
              <b>
                {s.issue || s.id === r.block?.stage ? (
                  <AlertCircle />
                ) : s.status === 'completed' ? (
                  <Check />
                ) : s.human ? (
                  <Hand />
                ) : (
                  index + 1
                )}
              </b>
              <span>{title(s.id)}</span>
              <small>
                {s.issue ||
                  (s.id === r.block?.stage ? '受阻' : undefined) ||
                  (count
                    ? count + ' 份成果'
                    : s === focus && s.status === 'pending'
                      ? ready
                        ? '待审核'
                        : '下一步'
                      : title(s.status))}
              </small>
              {!!count && <ChevronRight />}
            </button>
          )
        })}
      </div>
      {latest && (
        <button className="overview" onClick={() => view(latest.id)}>
          <div>
            <Image />
            {title(latest.slot)}
            <ChevronRight />
          </div>
          <img alt="最新图纸预览" src={url(latest.id)} />
        </button>
      )}
      {!r.stages.length && (
        <div className="nodata">运行已登记，等待编排者生成阶段计划。</div>
      )}
      <small className="timestamp">
        清单更新 ·{' '}
        {r.updated ? new Date(r.updated).toLocaleString('zh-CN') : '未知'}
      </small>
    </>
  )
}
function FileRow({
  file: f,
  view,
  url,
}: {
  file: DrawingFile
  view: (id: string) => void
  url: Props['url']
}) {
  return (
    <div className="asset">
      <button title={f.path} onClick={() => view(f.id)}>
        {picture(f) ? <Image /> : <FileText />}
        <div>
          <span>{title(f.slot)}</span>
          <small>
            {f.issue ||
              [f.format.toUpperCase(), size(f.bytes), f.revision]
                .filter(Boolean)
                .join(' · ')}
          </small>
        </div>
      </button>
      {!f.issue && (
        <a title={'下载 ' + f.name} href={url(f.id, true)} download={f.name}>
          <Download size={16} />
        </a>
      )}
    </div>
  )
}

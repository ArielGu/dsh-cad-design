import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import { ChevronRight, Terminal, Copy, Check } from 'lucide-react'
import type { Chat, Pending } from '@dsh/shared/types/workspace'
import type { Action } from '@dsh/shared/contracts/client'
export function Messages({ chat }: { chat: Chat }) {
  const log = useRef<HTMLDivElement>(null),
    follow = useRef(true)
  const [copied, copy] = useState('')
  useEffect(() => {
    const el = log.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [chat])
  return (
    <div
      className="scroll"
      ref={log}
      onScroll={(e) => {
        const t = e.currentTarget
        follow.current = t.scrollHeight - t.scrollTop - t.clientHeight < 100
      }}
    >
      <div className="messages">
        {chat.messages?.map((m) =>
          m.kind === 'tool' ? (
            <details key={m.id}>
              <summary>
                <Terminal size={15} />
                <span>{m.text}</span>
                <small>{m.status}</small>
                <ChevronRight size={14} />
              </summary>
              <pre>
                {m.text}
                {'\n'}
                {m.details}
              </pre>
            </details>
          ) : m.kind === 'assistant' ? (
            m.text && (
              <article key={m.id}>
                <Markdown
                  skipHtml
                  components={{
                    img: ({ alt }) => <span>{alt}</span>,
                    a: ({ href, children }) => (
                      <a href={href} rel="noreferrer" target="_blank">
                        {children}
                      </a>
                    ),
                  }}
                >
                  {m.text}
                </Markdown>
                <button
                  title="复制回复"
                  onClick={() =>
                    navigator.clipboard.writeText(m.text).then(() => {
                      copy(m.id)
                      setTimeout(() => copy(''), 1500)
                    })
                  }
                >
                  {copied === m.id ? <Check /> : <Copy />}
                </button>
              </article>
            )
          ) : (
            <div key={m.id} className={m.kind}>
              {m.text}
            </div>
          ),
        )}
        {chat.turn && (
          <div className="working">
            <i />
            正在执行…
          </div>
        )}
      </div>
    </div>
  )
}
export function RequestCard({
  card,
  run,
}: {
  card: Pending
  run: (a: Action) => void
}) {
  const [answers, set] = useState<Record<string, string>>({})
  return (
    <div className="request">
      <strong>{card.title}</strong>
      <pre>{card.details}</pre>
      {card.questions?.map((q) => (
        <label key={q.id}>
          {q.question}
          <div className="choices">
            {q.options?.map((o) => (
              <button
                key={o.label}
                title={o.description}
                className={answers[q.id] === o.label ? 'selected' : ''}
                onClick={() => set({ ...answers, [q.id]: o.label })}
              >
                {o.label}
              </button>
            ))}
          </div>
          <input
            type={q.isSecret ? 'password' : 'text'}
            value={answers[q.id] ?? ''}
            onChange={(e) => set({ ...answers, [q.id]: e.target.value })}
          />
        </label>
      ))}
      <div className="actions">
        <button
          onClick={() => run({ type: 'reply', id: card.id, allow: false })}
        >
          {card.questions ? '跳过' : '拒绝'}
        </button>
        <button
          className="primary"
          disabled={card.questions?.some((q) => !answers[q.id]?.trim())}
          onClick={() =>
            run({ type: 'reply', id: card.id, allow: true, answers })
          }
        >
          {card.questions ? '提交' : '允许本次'}
        </button>
      </div>
    </div>
  )
}

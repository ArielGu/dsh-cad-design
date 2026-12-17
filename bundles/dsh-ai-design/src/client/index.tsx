import type { ComponentType, ReactNode } from 'react'
import { Workspace } from './Workspace'
type Dispose = () => void
type PanelProps = { sessionId: string }
interface ClientHost {
  sessions: { create(): Promise<string> }
  uiWorkspace: { openSession(id: string): void }
  effect(setup: () => Dispose, name: string): void
  sidebarRightTabs: {
    register(tab: {
      id: string
      kind: string
      title(): string
      guide: {
        id: string
        order: number
        title(): string
        description(): string
        icon(): ReactNode
      }[]
    }): Dispose
  }
  slots: {
    inject(slot: string, setup: () => Dispose): Dispose
    register(
      slot: { name: string; key: string },
      component: ComponentType<PanelProps>,
    ): Dispose
  }
}
export const inject = [
  'slots',
  'sidebarRightTabs',
  'sidebarRight',
  'sessions',
  'uiWorkspace',
]
// Persisted DSH layouts refer to this tab ID.
const id = 'dsh-design-pilot'
export function apply(ctx: ClientHost) {
  function Panel({ sessionId }: PanelProps) {
    async function create() {
      const next = await ctx.sessions.create()
      ctx.uiWorkspace.openSession(next)
    }
    return (
      <>
        <button className="drawingCreate" onClick={create}>
          新建审阅会话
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

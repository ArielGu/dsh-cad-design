import type { IncomingMessage, ServerResponse } from 'node:http'
import type { openReview } from '@dsh/server'
import type { DrawingPin, DrawingReader } from '../types/drawing.ts'
import type { RunUpdate } from '../types/workflow.ts'
import type { specialists } from '../agents/specialists.ts'
import type { confirmationFlow } from '../workflow/confirmation.ts'
import type { bindTestRun } from '../executor/index.ts'

export type Service = Awaited<ReturnType<typeof openReview>>
export type Sandbox = Awaited<ReturnType<typeof bindTestRun>>
export interface Peer {
  id: string
  signal: AbortSignal
  principal: { kind: string }
}
export interface Workspace {
  id: string
  title: string
  sessionIds: readonly string[]
}
export interface Reviewer {
  requestReview(
    args: Record<string, unknown>,
    signal: AbortSignal,
    callId: string,
    valid: () => boolean,
  ): Promise<unknown>
  snapshot(): { request?: string } | null
  start(request: string, version: string): boolean
  cancel(request: string): boolean
  validate(): void
  close(): void
}
export interface LifecycleHost {
  agents: {
    get(
      id: string,
    ): { status: string; cancel(reason: { kind: 'user' }): void } | undefined
  }
  on(
    name: 'workspace/session-stop',
    listener: (event: { sessionId: string }) => void,
  ): void
  on(
    name: 'session/disposed' | 'agent/disposed',
    listener: (event: { id: string }) => void,
  ): void
  on(
    name: 'agent/pre-step',
    listener: (
      event: { agent: { id: string }; signal: AbortSignal },
      next: () => Promise<unknown>,
    ) => Promise<unknown>,
  ): void
  effect(setup: () => () => void | Promise<void>, label: string): void
}
export interface ReviewHost extends LifecycleHost {
  sessions: { get(id: string): unknown }
  workspaceRegistry: {
    create(path: string): Promise<Workspace>
    archivedSessionIds: readonly string[]
  }
  sessionController: {
    create(input: {
      workspaceId: string
      agentPreset: string
    }): Promise<{ sessionId: string }>
    rename(input: { sessionId: string; title: string }): Promise<unknown>
  }
  webServer: {
    getOrigin(): string
    register(route: {
      kind: 'prefix'
      path: string
      auth: 'required'
      handler: (
        req: IncomingMessage,
        res: ServerResponse,
        peer: Peer,
      ) => Promise<unknown>
    }): () => void
  }
  drawingAgents: {
    bind(config: {
      project: string
      session: string
      service: Service
      packHash: string
      changed: () => void
    }): Reviewer
  }
}
export interface DrawingHost extends ReviewHost {
  agentPresets: {
    defaultId: string
    presetForSession(session: unknown): string | undefined
    register(
      preset: ReturnType<typeof specialists>[number],
    ): Promise<() => void>
  }
  provide(name: 'drawingReader', handler: DrawingReader): void
}
export interface ProjectBinding {
  source: string
  pin: DrawingPin
  production?: { environment?: string; assetRoot?: string }
}
export type Flow = ReturnType<typeof confirmationFlow>
export type DeliveryHandler = (update: RunUpdate) => Promise<void>
export type Production = (
  config: ProjectBinding,
  changed: () => void,
  delivered: DeliveryHandler,
) => Flow
export type Progress = { stage: string; checkpoint: string; elapsed?: number }
export interface SessionEntry extends ProjectBinding {
  project: string
  binding: string
  keyHash: string
  session?: string
  service: Service
  controller: AbortController
  busy?: boolean
  flow?: Flow
  agent?: Reviewer
  progress?: Progress | null
  notify(progress: Progress | null): void
  rebind: DeliveryHandler
}
export type ResolveSession = (id: string) => SessionEntry | undefined

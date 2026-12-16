import type { Action } from '@dsh/shared/contracts/client'
import type { Snapshot, Engine } from '@dsh/shared/types/workspace'

export type RuntimeAction = Exclude<Action, { type: 'refresh' }> & {
  context?: string
}
export type Result = { id?: string; url?: string }
export interface Runtime {
  readonly engine: Engine
  readonly state: Snapshot
  start(): Promise<void>
  execute(action: RuntimeAction): Promise<Result>
  stop(): Promise<void>
}

import type { Run } from '@dsh/shared/types/workflow'
export interface RecoveryEvidence {
  run: Run
  execution: string
  findings: { code: string; count: number }[]
  audit: {
    retry_safe: boolean
    retry_ready: boolean
    repair_validation_kind: string
    repair_validation_confirmed: boolean
  }
}
export type InspectRecovery = (
  signal: AbortSignal,
  session: string,
) => Promise<RecoveryEvidence>
export type RunUpdate = { version: string }

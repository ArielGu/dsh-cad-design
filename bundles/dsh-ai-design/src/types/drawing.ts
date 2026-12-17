import { z } from 'zod'
import type { RunPin, openReview } from '@dsh/server'

const identifier = z.string().regex(/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
// Preserve additional proof fields required by recovery and isolated executors.
export const pinSchema = z.looseObject({
  task: identifier,
  store: identifier,
  run: identifier,
  drawing: identifier,
  pack: identifier,
  packVersion: z.string().min(1),
  version: sha256,
  packHash: sha256,
  skillHash: sha256.optional(),
  orchestratorHash: sha256.optional(),
  receiptHash: sha256.optional(),
}) satisfies z.ZodType<RunPin>
export type DrawingPin = z.infer<typeof pinSchema>
export type RunReader = Pick<
  Awaited<ReturnType<typeof openReview>>,
  'refresh' | 'snapshot'
>
export const toolNames = [
  'drawing_get_run',
  'drawing_inspect_recovery',
  'drawing_request_review',
  'drawing_extract_cad',
  'drawing_prepare_ceiling',
  'drawing_advance_ceiling',
  'drawing_request_confirmation',
  'drawing_publish_approved',
  'drawing_generate_candidate',
  'drawing_validate_candidate',
  'drawing_apply_approved_candidate',
] as const
export type DrawingTool = (typeof toolNames)[number]
export type DrawingReader = (
  session: string,
  name: DrawingTool,
  args: Record<string, unknown>,
  signal: AbortSignal,
  callId: string,
) => Promise<unknown>

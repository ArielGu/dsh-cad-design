import { z } from 'zod'
import { sha } from './receipts.ts'

const path = z
  .string()
  .min(1)
  .refine(
    (value) => !value.split('/').some((p) => !p || p === '.' || p === '..'),
  )
export const reference = z.object({
  path,
  sha256: sha,
  bytes: z.number().int().nonnegative(),
  allowed_sections: z.array(z.string()).nullish(),
})
export const checkpointSchema = z.object({
  threadId: z.uuid(),
  file: path,
  sha256: sha,
})
export const packetSchema = z.object({
  run_id: z.string(),
  task_id: z.string(),
  stage: z.string(),
  agent_profile: z.literal('ceiling_semantic_vision'),
  profile_instance_id: z.string().regex(/^[\w-]+[.\w-]*$/),
  execution_boundary: z.object({
    agent_read_slots: z.array(z.string()),
    agent_read_knowledge: z.array(z.string()),
    response_hard_maximum_bytes: z.number().int().positive(),
  }),
  dispatch_contract: z.object({
    agent_dispatch_allowed: z.literal(true),
    parent_history_inherited: z.literal(false),
    fork_turns: z.literal('none'),
    dispatch_action: z.enum([
      'fresh_whole_plan_visual_iteration',
      'new_instance',
    ]),
    resume_same_profile_only: z.boolean().optional(),
    resume_profile_instance_id: z.string().nullish(),
  }),
  completion_contract: z.object({
    receipt_write_policy: z.literal('coordinator_from_agent_measurements'),
    receipt_path: path,
  }),
  recovery_context: z
    .object({ new_visual_pass_allowed: z.boolean().optional() })
    .nullish(),
  draft_outputs: z
    .array(
      z.object({
        name: z.string(),
        candidate_path: path,
        revision: z.number().int().min(1).max(6),
      }),
    )
    .min(1),
  required_artifacts: z.array(reference.extend({ slot: z.string() })),
  required_knowledge: z.array(reference.extend({ name: z.string() })),
  skill_execution_contracts: z.array(reference).min(1),
})
export const responseSchema = z.looseObject({
  sha256: sha.optional(),
  status: z.string().optional(),
  redispatch_allowed: z.boolean().optional(),
  packets: z
    .array(z.object({ packet: z.string(), packet_sha256: sha }))
    .optional(),
})
export function visionArguments(tool: string, input: unknown) {
  switch (tool) {
    case 'read_input':
      return {
        tool,
        ...z
          .strictObject({
            name: z.string().min(1),
            pointer: z.string(),
            offset: z.number().int().nonnegative(),
          })
          .parse(input),
      } as const
    case 'add_json':
      return {
        tool,
        ...z
          .strictObject({ name: z.string().min(1), json: z.string() })
          .parse(input),
      } as const
    case 'view_plans':
    case 'counters':
      z.strictObject({}).parse(input)
      return { tool } as const
    default:
      throw Error('未授权视觉工具')
  }
}

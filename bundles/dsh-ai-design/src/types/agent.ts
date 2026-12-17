import { z } from 'zod'

export const coordinator = 'project-orchestrator'
export const specialistLabels = {
  'reference-learning': '参考图学习',
  'target-adaptation': '目标空间适配',
  generation: '方案生成',
  review: '独立审查',
  export: '出图交付',
} as const

export const specialistId = z.enum(
  Object.keys(specialistLabels) as (keyof typeof specialistLabels)[],
)
export const teamSchema = z.object({
  roles: z.array(
    z.object({
      name: z.union([z.literal(coordinator), specialistId]),
      instructions: z.string().refine((value) => value.trim().length > 0),
    }),
  ),
  permissions: z.object({
    tools: z.tuple([]),
    writes: z.literal(false),
    network: z.literal(false),
    inheritHistory: z.literal(false),
  }),
})

// The external preset factory must return persona-only configurations.
export const personaSchema = z.strictObject({
  id: specialistId,
  order: z.number().int(),
  plugins: z.tuple([
    z.strictObject({
      id: z.literal('persona'),
      name: z.literal('@deepseek-ai/dsh-persona'),
      config: z.strictObject({
        prefix: z.string().min(1),
        complete: z.literal(true),
        includeRuntimeContext: z.literal(false),
      }),
    }),
  ]),
})

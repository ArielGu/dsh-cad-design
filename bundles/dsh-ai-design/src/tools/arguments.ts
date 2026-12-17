import { z } from 'zod'
import type { DrawingTool } from '../types/drawing.ts'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const version = { version: hash }
const stage = { stage: z.string().min(1), ...version }
const candidate = { ...version, candidate: hash }
const layer = z.string().refine((v) => v.trim().length > 0 && !v.includes('\0'))
const layers = z.array(layer)
const shapes = {
  drawing_get_run: {},
  drawing_inspect_recovery: stage,
  drawing_request_review: stage,
  drawing_extract_cad: version,
  drawing_prepare_ceiling: {
    ...version,
    perimeter: z.union([z.literal(''), layer]),
    walls: layers,
    columns: layers,
    doors: layers,
    candidates: layers,
    labels: layers,
  },
  drawing_advance_ceiling: version,
  drawing_request_confirmation: version,
  drawing_publish_approved: { ...candidate, request: z.uuid() },
  drawing_generate_candidate: version,
  drawing_validate_candidate: candidate,
  drawing_apply_approved_candidate: candidate,
} satisfies Record<DrawingTool, z.ZodRawShape>

// DSH publishes an open parameter object. Enforce the exact same fields
// at execution time, without stripping user-supplied extra keys.
export function parameters(name: DrawingTool) {
  return Object.fromEntries(
    Object.entries(shapes[name]).map(([key, value]) => [
      key,
      value === layers
        ? ({
            type: 'array',
            items: { type: 'string' },
            required: true,
          } as const)
        : ({ type: 'string', required: true } as const),
    ]),
  )
}
export function toolArguments(
  name: DrawingTool,
  input: unknown,
  currentVersion?: string,
) {
  if (!Object.hasOwn(shapes, name)) throw Error('未知绘图工具')
  const result = z.strictObject(shapes[name]).safeParse(input)
  if (!result.success) throw Error('绘图工具参数无效')
  const args: Record<string, unknown> = result.data
  if (
    currentVersion !== undefined &&
    name !== 'drawing_get_run' &&
    args.version !== currentVersion
  )
    throw Error('清单版本已过期')
  return args
}

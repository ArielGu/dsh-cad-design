import { z } from 'zod'
import type { Snapshot } from '../types/workspace.ts'
const id = z.string().min(1).max(160)
export const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('refresh') }),
  z.object({ type: z.literal('retry') }),
  z.object({ type: z.literal('login') }),
  z.object({ type: z.literal('history') }),
  z.object({ type: z.literal('open'), id }),
  z.object({
    type: z.literal('rename'),
    id,
    title: z.string().trim().min(1).max(100),
  }),
  z.object({
    type: z.literal('send'),
    engine: z.enum(['codex', 'harness']).optional(),
    material: z.object({ key: id, version: id }).optional(),
    id: id.optional(),
    text: z.string().trim().min(1).max(50000),
    model: id,
    effort: id,
    run: z.object({ key: id, version: id }).optional(),
  }),
  z.object({ type: z.literal('stop'), id, turn: id }),
  z.object({
    type: z.literal('reply'),
    id,
    allow: z.boolean(),
    answers: z.record(id, z.string().max(20000)).optional(),
  }),
])
export type Action = z.infer<typeof action>
export type Project = { id: string; name: string; path: string }
export interface DshClient {
  artifactUrl(project: string, id: string, download?: boolean): string
  projects(): Promise<Project[]>
  execute(
    project: string,
    command: Action,
  ): Promise<{ id?: string; url?: string }>
  subscribe(
    project: string,
    receive: (s: Snapshot) => void,
    offline: () => void,
  ): () => void
}

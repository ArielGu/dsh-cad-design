import type { CheckoutRecord } from '../workflow/ceiling.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type Advance = (
  project: { root: string; pin: { version: string } },
  record: CheckoutRecord,
  signal: AbortSignal,
) => Promise<string>
interface Host {
  sessions: { get(id: string): { header: { origin: string } } | undefined }
  agentPresets: {
    presetForSession(session: unknown): string | undefined
    defaultId: string
  }
  effect(fn: () => () => void, label: string): void
  commands: {
    register(def: {
      name: string
      definitionId: string
      description: string
      handler(input: {
        agent: { id: string }
        rawInput: string
        signal: AbortSignal
        commandId: string
      }): Promise<{ kind: string; text: string }>
    }): () => void
  }
}
// Human-only DSH command. The model cannot grant approval or choose a project.
export const inject = ['commands', 'sessions', 'agentPresets', 'drawingReader']
export function registerCheckout(ctx: Host, advance: Advance) {
  const dir = process.env.DSH_REVIEW
  if (!dir) throw Error('缺少 DSH_REVIEW')
  let started = false
  ctx.effect(
    () =>
      ctx.commands.register({
        name: 'ceiling-checkout',
        definitionId: 'drawing-checkout',
        description: '核对已绑定的天花方案并执行已批准的阶段',
        async handler({ agent, rawInput, signal, commandId }) {
          const session = ctx.sessions.get(agent.id)
          const [project] = JSON.parse(
            await readFile(join(dir, 'projects.json'), 'utf8'),
          )
          const binding = JSON.parse(
            await readFile(join(dir, project.project + '.json'), 'utf8'),
          )
          const role =
            session &&
            (ctx.agentPresets.presetForSession(session) ??
              ctx.agentPresets.defaultId)
          if (
            started ||
            rawInput.trim() ||
            !session ||
            session.header.origin === 'subagent' ||
            role !== 'project-orchestrator' ||
            binding.session !== agent.id ||
            binding.project !== project.project
          )
            return { kind: 'error', text: '拒绝未绑定、重复或非主角色请求' }
          started = true
          const log = {
            commandId,
            session: agent.id,
            role,
            project: project.project,
          }
          try {
            const status = await advance(project, log, signal)
            await writeFile(
              join(dir, 'result.json'),
              JSON.stringify({ ...log, status }),
              { flag: 'wx' },
            )
            return { kind: 'success', text: status }
          } catch (error) {
            await writeFile(
              join(dir, 'result.json'),
              JSON.stringify({
                ...log,
                error:
                  error instanceof Error
                    ? error.stack?.slice(0, 1400)
                    : 'checkout failed',
              }),
              { flag: 'wx' },
            )
            return { kind: 'error', text: '已暂停，请核对项目回执' }
          }
        },
      }),
    'drawing checkout',
  )
}

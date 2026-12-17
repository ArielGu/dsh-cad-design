import { toolArguments } from './tools/arguments.ts'
import type {
  DrawingHost,
  ResolveSession,
  DeliveryHandler,
  ProjectBinding,
} from './runtime/host.ts'
import { coordinator } from './types/agent.ts'
import { pinSchema } from './types/drawing.ts'
import { z } from 'zod'
import { advance } from './workflow/front.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inject as reviewServices, mountReview } from './server/routes.ts'
import { withSession } from './runtime/lifecycle.ts'
import { drawingReader } from './tools/reader.ts'
import { bindTestRun } from './executor/index.ts'
import { specialists } from './agents/specialists.ts'
import { recoveryEvidence } from './project/recovery.ts'

import { confirmationFlow } from './workflow/confirmation.ts'
import { prepareDelivery } from './workflow/production.ts'
export const inject = [...reviewServices, 'agentPresets']
export async function apply(ctx: DrawingHost) {
  const dir = process.env.DSH_REVIEW
  if (!dir) throw Error('缺少 DSH_REVIEW')

  const team = JSON.parse(readFileSync(join(dir, 'team.json'), 'utf8'))
  for (const preset of specialists(team)) {
    const dispose = await ctx.agentPresets.register(preset)
    ctx.effect(() => dispose, 'drawing role ' + preset.id)
  }
  const canDelegate = (id: string) => {
    const session = ctx.sessions.get(id)
    return (
      !!session &&
      (ctx.agentPresets.presetForSession(session) ??
        ctx.agentPresets.defaultId) === coordinator
    )
  }
  let testRun: Awaited<ReturnType<typeof bindTestRun>> | undefined
  if (process.env.DSH_DRAWING_TEST_RUN === '1') {
    const configs = z
      .array(z.object({ root: z.string().min(1), pin: pinSchema }))
      .parse(JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')))
    if (configs.length !== 1 || process.env.DSH_CODEX_HOME)
      throw Error('Dedicated test profile required')
    testRun = await bindTestRun(configs[0].root, configs[0].pin)
  }
  return mountReview(
    ctx,
    (resolve: ResolveSession) => {
      const read = drawingReader(
        (id) => resolve(id)?.service,
        (signal, id) => {
          const entry = resolve(id)
          if (!entry?.source) throw Error('未配置恢复证据')
          return recoveryEvidence(entry.source, entry.pin, signal)
        },
      )
      ctx.provide('drawingReader', async (id, name, input, caller, callId) => {
        const entry = resolve(id)
        if (!entry) throw Error('请在当前会话打开绘图工作区并绑定审阅码')
        if (!canDelegate(id) || !callId) throw Error('仅主会话可操作')
        const args = toolArguments(name, input, entry.pin.version)
        return withSession(entry, caller, async (signal) => {
          if (
            name === 'drawing_extract_cad' ||
            name === 'drawing_prepare_ceiling' ||
            name === 'drawing_advance_ceiling' ||
            name === 'drawing_request_confirmation' ||
            name === 'drawing_publish_approved'
          ) {
            if (!entry.flow || !canDelegate(id))
              throw Error('未绑定正式出图主会话')
            if (entry.busy) throw Error('阶段执行中')
            if (
              [
                'drawing_extract_cad',
                'drawing_prepare_ceiling',
                'drawing_advance_ceiling',
              ].includes(name)
            )
              return advance(entry, {
                name,
                args,
                session: id,
                signal,
                callId,
                valid: () =>
                  !signal.aborted && resolve(id) === entry && canDelegate(id),
              })
            return entry.flow.execute({
              name,
              args,
              session: id,
              signal,
              callId,
              version: entry.pin.version,
              valid: () =>
                !signal.aborted && resolve(id) === entry && canDelegate(id),
            })
          }
          if (testRun) {
            if (!canDelegate(id)) throw Error('未绑定测试项目')
            if (name === 'drawing_get_run')
              return { version: entry.pin.version, run: entry.pin.run }
            return testRun.agent({ session: id, role: coordinator })(
              name,
              args,
              callId,
              signal,
            )
          }
          if (name !== 'drawing_request_review')
            return read(id, name, args, signal)
          if (!entry.agent || !canDelegate(id))
            throw Error('当前主会话未授权 Codex 复核')
          const valid = () => resolve(id) === entry && canDelegate(id)
          return entry.agent.requestReview(args, signal, callId, valid)
        })
      })
    },
    canDelegate,
    testRun,
    process.env.DSH_DRAWING_PRODUCTION === '1'
      ? (
          config: ProjectBinding,
          changed: () => void,
          delivered: DeliveryHandler,
        ) =>
          confirmationFlow(
            (signal: AbortSignal) =>
              prepareDelivery(
                {
                  source: config.source,
                  pin: config.pin,
                  options: config.production,
                },
                signal,
              ),
            changed,
            delivered,
          )
      : undefined,
  )
}

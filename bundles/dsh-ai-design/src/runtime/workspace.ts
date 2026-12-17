import { manifestMetadata } from '../project/repository.ts'
import { readFileSync, watchFile, unwatchFile } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { coordinator } from '../types/agent.ts'
import { workspaceConfig } from './catalog.ts'
import {
  bindSession,
  configSchema,
  openSession,
  taskId,
  type Config,
} from './session.ts'
import { sessionLifecycle } from './lifecycle.ts'
import type { ReviewHost, SessionEntry, Production } from './host.ts'

export async function openWorkspace(
  ctx: ReviewHost,
  publish: (entry: SessionEntry) => void,
  production?: Production,
) {
  const dir = process.env.DSH_REVIEW ?? ''
  if (!dir) throw Error('缺少 DSH_REVIEW')
  const path = process.env.DSH_DRAWING_WORKSPACE
  const catalog = process.env.DSH_WORKSPACE_FILE
  const configs = z
    .array(configSchema)
    .min(1)
    .parse(JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')))
  const workspace = path ? await ctx.workspaceRegistry.create(path) : undefined
  const sessions = new Map<string, SessionEntry>()
  const projects = new Map<string, SessionEntry>()
  const lifecycle = workspace ? sessionLifecycle(ctx, sessions) : undefined
  const belongs = (id: string) =>
    !workspace ||
    (workspace.sessionIds.includes(id) &&
      !ctx.workspaceRegistry.archivedSessionIds.includes(id))
  let closed = false
  function connect(entry: SessionEntry) {
    if (process.env.DSH_CODEX_HOME && entry.session && !entry.agent)
      entry.agent = ctx.drawingAgents.bind({
        project: entry.project,
        session: entry.session,
        service: entry.service,
        packHash: entry.pin.packHash,
        changed: () => publish(entry),
      })
  }
  async function install(config: Config) {
    const id = workspace ? taskId(config) : config.keyHash
    if (projects.has(id) || config.workspacePath !== path)
      throw Error('工作区配置冲突')
    if (
      production &&
      ((!workspace && configs.length !== 1) ||
        !config.production ||
        config.source !== config.root)
    )
      throw Error('正式出图配置无效')
    const entry = await openSession(
      dir,
      config,
      !!workspace,
      publish,
      production,
    )
    if (closed || (entry.session && sessions.has(entry.session))) {
      await entry.service.close()
      throw Error('Invalid review binding')
    }
    if (entry.session) sessions.set(entry.session, entry)
    projects.set(id, entry)
    connect(entry)
    return entry
  }
  async function provision(entry: SessionEntry) {
    if (!workspace || entry.session || closed) return
    const { sessionId } = await ctx.sessionController.create({
      workspaceId: workspace.id,
      agentPreset: coordinator,
    })
    if (!belongs(sessionId)) throw Error('新会话未归属当前工作区')
    bindSession(entry, sessionId, sessions)
    await ctx.sessionController.rename({
      sessionId,
      title: entry.pin.run.slice(0, 100),
    })
  }
  // DSH must finish registering drawingReader before activating the preset.
  let queue: Promise<void> = Promise.resolve()
  ctx.effect(
    () => async () => {
      closed = true
      await queue.catch(() => {})
      await Promise.allSettled(
        [...projects.values()].map(async (entry) => {
          entry.flow?.close()
          entry.agent?.close()
          await entry.service.close()
        }),
      )
    },
    'drawing sessions',
  )
  for (const config of configs) await install(config)
  const ready = (queue = new Promise<void>((resolve) =>
    setImmediate(resolve),
  ).then(async () => {
    for (const entry of projects.values()) await provision(entry)
  }))
  ready.catch((error) => console.error('绘图会话初始化失败', error.message))
  if (workspace && catalog && path) {
    const original = configs[0]
    const reload = async () => {
      const next = await workspaceConfig(catalog)
      if (
        next.workspace.name !== basename(path) ||
        next.project.source !== original.source ||
        next.project.roles !== (original.roles ?? original.source)
      )
        throw Error('工作区来源不一致')
      for (const pin of next.workspace.pins) {
        if (closed) return
        const config = { ...original, pin, metadata: manifestMetadata(pin) }
        if (!projects.has(taskId(config)))
          await provision(await install(config))
      }
    }
    const update = () => {
      queue = queue
        .then(reload)
        .catch((error) => console.error('加载新增绘图任务失败', error.message))
    }
    ctx.effect(() => {
      watchFile(catalog, { interval: 750, persistent: false }, update)
      return () => unwatchFile(catalog, update)
    }, 'drawing task catalog')
  }
  return { workspace, sessions, projects, lifecycle, belongs, ready, connect }
}

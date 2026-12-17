import { readFile, realpath } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { pinSchema } from '../types/drawing.ts'

const path = z.string().min(1)
const projectSchema = z.object({
  source: path,
  roles: path.optional(),
  pin: pinSchema,
})
export const workspaceName = z.string().regex(/^[a-zA-Z0-9][\w.-]*$/)
const catalogSchema = z.object({
  name: workspaceName,
  runs: z.array(path).min(1),
})
export const workspaceSchema = z.object({
  file: path.optional(),
  name: workspaceName,
  pins: z.array(pinSchema).min(1),
})
export type WorkspaceConfig = z.infer<typeof workspaceSchema>

export async function projectConfig(
  file = process.env.DSH_PROJECT_CONFIG || resolve('.dsh/project.json'),
) {
  const raw = await readFile(file, 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT')
        throw Error(
          '缺少项目配置，请设置 DSH_PROJECT_CONFIG 或创建 .dsh/project.json',
        )
      throw error
    },
  )
  const { source, roles, pin } = projectSchema.parse(JSON.parse(raw))
  return {
    source: await realpath(resolve(dirname(file), source)),
    roles: await realpath(resolve(dirname(file), roles ?? source)),
    pin,
  }
}

export async function workspaceConfig(file = resolve('.dsh/workspace.json')) {
  const { name, runs } = catalogSchema.parse(
    JSON.parse(await readFile(file, 'utf8')),
  )
  const tasks = await Promise.all(
    runs.map((item) => projectConfig(resolve(dirname(file), item))),
  )
  const [project] = tasks
  const ids = new Set<string>()
  for (const { source, roles, pin } of tasks) {
    const id = JSON.stringify([pin.task, pin.run])
    if (ids.has(id) || source !== project.source || roles !== project.roles)
      throw Error('工作区须绑定同一来源的不同 Run')
    ids.add(id)
  }
  return {
    project,
    workspace: { file: resolve(file), name, pins: tasks.map((t) => t.pin) },
    production: true,
  }
}

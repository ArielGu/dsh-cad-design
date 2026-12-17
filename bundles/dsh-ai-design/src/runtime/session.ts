import { manifestMetadata, openRepository } from '../project/repository.ts'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { join } from 'node:path'
import { z } from 'zod'
import { digest } from '@dsh/server'
import { pinSchema } from '../types/drawing.ts'
import type { SessionEntry, Production } from './host.ts'

const hash = z.string().regex(/^[0-9a-f]{64}$/)
export const configSchema = z.object({
  source: z.string().min(1),
  root: z.string().min(1),
  roles: z.string().optional(),
  project: hash,
  keyHash: hash,
  pin: pinSchema,
  workspacePath: z.string().optional(),
  production: z
    .object({
      assetRoot: z.string().optional(),
      environment: z.string().optional(),
    })
    .optional(),
  metadata: z.record(z.string(), hash),
})
export type Config = z.infer<typeof configSchema>
const savedSchema = z.object({
  session: z.string().min(1),
  project: hash,
  pin: pinSchema,
})
export function taskId(config: Config) {
  return digest(
    JSON.stringify([config.project, config.pin.task, config.pin.run]),
  )
}
export function bindSession(
  entry: SessionEntry,
  session: string,
  sessions: Map<string, SessionEntry>,
) {
  if (entry.session || sessions.has(session)) throw Error('会话已绑定')
  writeFileSync(
    entry.binding,
    JSON.stringify({ session, project: entry.project, pin: entry.pin }),
    { flag: 'wx', mode: 0o600 },
  )
  entry.session = session
  sessions.set(session, entry)
}
export async function openSession(
  dir: string,
  config: Config,
  workspace: boolean,
  publish: (entry: SessionEntry) => void,
  production?: Production,
) {
  const binding = join(
    dir,
    (workspace ? taskId(config) : config.project) + '.json',
  )
  let session: string | undefined
  if (existsSync(binding)) {
    const saved = savedSchema.parse(JSON.parse(readFileSync(binding, 'utf8')))
    if (workspace) {
      config.pin = { ...config.pin, version: saved.pin.version }
      config.metadata = manifestMetadata(config.pin)
    }
    if (
      saved.project !== config.project ||
      !isDeepStrictEqual(saved.pin, config.pin)
    )
      throw Error('Invalid review binding')
    session = saved.session
  }
  let active: SessionEntry | undefined
  const service = await openRepository(config, () => {
    if (!active) return
    active.agent?.validate()
    publish(active)
  })
  const entry: SessionEntry = {
    binding,
    session,
    service,
    project: config.project,
    source: config.source,
    controller: new AbortController(),
    keyHash: config.keyHash,
    pin: config.pin,
    notify(progress) {
      entry.progress = progress
      publish(entry)
    },
    async rebind(result) {
      if (!production || !entry.session) throw Error('未授权版本推进')
      const pin = { ...config.pin, version: hash.parse(result.version) }
      const metadata = manifestMetadata(pin)
      const next = await openRepository({ ...config, pin, metadata }, () =>
        publish(entry),
      )
      try {
        if (workspace) {
          writeFileSync(
            binding + '.next',
            JSON.stringify({
              session: entry.session,
              project: entry.project,
              pin,
            }),
            { mode: 0o600 },
          )
          renameSync(binding + '.next', binding)
        }
      } catch (error) {
        await next.close()
        throw error
      }
      const previous = entry.service
      entry.service = next
      config.pin = entry.pin = pin
      config.metadata = metadata
      await previous.close()
      publish(entry)
    },
  }
  active = entry
  entry.flow = production?.(config, () => publish(entry), entry.rebind)
  return entry
}

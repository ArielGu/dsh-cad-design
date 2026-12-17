import {
  selectProvider,
  workspaceDirectory,
} from '../bundles/dsh-ai-design/src/providers/selection.ts'
import { openResident } from './open-web.mjs'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { mkdir, realpath, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { digest, lockEntry } from '@dsh/server'
import currentRelease from '../releases/current.json' with { type: 'json' }
import {
  projectConfig,
  workspaceConfig,
} from '../bundles/dsh-ai-design/src/runtime/catalog.ts'
export { projectConfig, workspaceConfig }
class EntryBusy extends Error {}
export const runtime = resolve('.dsh')
export async function start({
  base = runtime,
  release = currentRelease,
  project,
  workspace,
  codex = false,
  production = false,
  prepare,
  stdio,
  testKey,
  trace,
  provider = process.env.DSH_MODEL_PROVIDER ?? 'codex',
} = {}) {
  const { source, roles, pin } = project ?? (await projectConfig())
  const selected = selectProvider(provider, testKey)
  const install = workspace
    ? workspaceDirectory(base, selected)
    : join(
        base,
        'profiles',
        digest(
          JSON.stringify([
            source,
            pin.task,
            pin.store,
            pin.run,
            ...(selected === 'codex'
              ? ['codex-main']
              : selected === 'test'
                ? ['test-main']
                : []),
            ...(production ? ['production', pin.version] : []),
          ]),
        ),
      )
  const modules = join(base, 'node_modules')
  await realpath(join(modules, '@deepseek-ai/dsh/lib/bin.js')).catch(() => {
    throw Error('请先运行 pnpm setup:dsh')
  })
  let releaseLock
  try {
    releaseLock = lockEntry('review')
  } catch (error) {
    if (error.cause?.errcode !== 5) throw error
    throw new EntryBusy(error.message, { cause: error })
  }

  let locked = true
  function unlock() {
    if (locked) {
      locked = false
      releaseLock()
    }
  }
  try {
    if (workspace)
      await mkdir(join(base, 'application'), { recursive: true, mode: 0o700 })
    await mkdir(install, { recursive: true, mode: 0o700 })
    const link = join(install, 'node_modules')
    try {
      await symlink(modules, link, 'dir')
    } catch (error) {
      if (
        error.code !== 'EEXIST' ||
        (await realpath(link)) !== (await realpath(modules))
      )
        throw error
    }
    execFileSync(
      process.execPath,
      [
        resolve('deployment/manage.mjs'),
        'install',
        resolve('releases', release.file),
        release.sha256,
      ],
      { cwd: install, env: { ...process.env, LC_ALL: 'C' } },
    )

    const home = join(install, 'home')
    if (prepare) await prepare(home)
    const installed = await import(
      pathToFileURL(
        join(home, 'profiles/web/node_modules/dsh-ai-design/launch.mjs'),
      )
    )
    const app = await installed.openProject({
      home,
      bin: join(modules, '@deepseek-ai/dsh/lib/bin.js'),
      source,
      roles,
      pin,
      workspace,
      codex,
      production,
      stdio,
      testKey,
      provider,
      trace,
      apiKey: testKey ? '' : process.env.DEEPSEEK_API_KEY,
      unlock,
    })
    return {
      ...app,
      exposeConnection: () => {
        if (installed.exposeConnection) installed.exposeConnection(app, install)
        else {
          app.child.stdout.pipe(process.stdout)
          app.child.stderr.pipe(process.stderr)
        }
      },
      serve: () => installed.serve(app),
    }
  } catch (error) {
    unlock()
    throw error
  }
}
if (import.meta.main) {
  const flags = process.argv.slice(2)
  if (flags.some((f) => !['--codex', '--production'].includes(f)))
    throw Error(
      '使用 DSH_PROJECT_CONFIG 选择项目，可选 --codex 或 --production',
    )
  const resident =
    !process.env.DSH_PROJECT_CONFIG &&
    !flags.includes('--codex') &&
    existsSync(join(runtime, 'workspace.json'))
  try {
    const app = await start({
      codex: flags.includes('--codex'),
      production: flags.includes('--production'),
      ...(resident ? { ...(await workspaceConfig()), stdio: 'pipe' } : {}),
    })
    console.log('旧线程请停止本服务后使用 pnpm start:legacy')
    if (resident) app.exposeConnection()
    await app.serve()
  } catch (error) {
    if (!(error instanceof EntryBusy)) throw error
    if (!resident || !(await openResident())) {
      console.error(
        '绘图工作台已被其他入口占用，或服务仍在启动。请核对原终端及模型配置，切换入口前请先停止原服务。',
      )
      process.exitCode = 1
    }
  }
}

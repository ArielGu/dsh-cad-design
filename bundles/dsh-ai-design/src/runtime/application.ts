import { manifestMetadata } from '../project/repository.ts'
import {
  selectProvider,
  providerEnvironment,
  bindProvider,
} from '../providers/selection.ts'
import { workspaceSchema, type WorkspaceConfig } from './catalog.ts'
import type { DrawingPin } from '../types/drawing.ts'
import type { ChildProcess, StdioOptions } from 'node:child_process'
import { writeFileSync, renameSync, rmSync } from 'node:fs'
import { z } from 'zod'
import { pinSchema } from '../types/drawing.ts'
import { randomBytes } from 'node:crypto'
import {
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { spawn } from 'node:child_process'
import { loadTeam } from '../agents/loader.ts'
import { digest, lockEntry } from '@dsh/server'
import { stageProject } from '../project/snapshot.ts'

interface LaunchOptions {
  home: string
  bin: string
  source: string
  roles?: string
  pin: DrawingPin
  workspace?: WorkspaceConfig
  codex?: boolean
  production?: boolean | { environment?: string; assetRoot?: string }
  testProject?: string
  stdio?: StdioOptions
  apiKey?: string
  testKey?: string
  provider?: string
  trace?: string
  unlock?: () => void
}
export type Application = Awaited<ReturnType<typeof openProject>>
export async function openProject({
  home,
  bin,
  source,
  roles = source,
  pin,
  workspace,
  codex = false,
  production = false,
  testProject,
  stdio = 'inherit',
  apiKey = process.env.DEEPSEEK_API_KEY,
  testKey,
  provider = process.env.DSH_MODEL_PROVIDER ?? 'codex',
  trace,
  unlock,
}: LaunchOptions) {
  if (!pinSchema.safeParse(pin).success)
    throw Error('项目配置缺少 Run 或版本指纹')
  if (workspace) workspace = workspaceSchema.parse(workspace)
  const selected = selectProvider(provider, testKey)
  const mainCodex = selected === 'codex'
  source = await realpath(source)
  roles = await realpath(roles)
  if (production && (testProject || codex))
    throw Error('正式出图使用独立 Profile')
  const sandbox = testProject
    ? z
        .object({ root: z.string().min(1), pin: pinSchema })
        .parse(JSON.parse(await readFile(testProject, 'utf8')))
    : undefined
  if (testProject && (sandbox?.pin?.task !== 'drawing-sandbox' || codex))
    throw Error('Invalid sandbox')
  unlock ??= lockEntry('review', process.env.DSH_RELEASE_TEST_LOCK || undefined)
  const work = join(home, 'work')
  let staged: Awaited<ReturnType<typeof stageProject>> | undefined
  let child: ChildProcess | undefined
  let done: Promise<[number | null, NodeJS.Signals | null]> | undefined
  let closing: Promise<void> | undefined
  const dir = join(home, 'review', digest(source))
  const key = randomBytes(24).toString('hex')
  const save = (name: string, obj: unknown) =>
    writeFile(join(dir, name + '.json'), JSON.stringify(obj), { mode: 0o600 })
  const stop = () => {
    if (child?.exitCode === null && !child.signalCode && !child.killed)
      child.kill('SIGTERM')
  }
  const close = () => (closing ??= dispose())
  async function dispose() {
    try {
      stop()
      if (done) await done
      if (staged) {
        await rm(staged.config.root, { recursive: true, force: true })
        console.log('Unchanged source files', await staged.unchanged())
      }
    } finally {
      unlock?.()
    }
  }
  try {
    await mkdir(work, { recursive: true, mode: 0o700 })
    await bindProvider(home, selected)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    // Keep an interrupted snapshot for inspection, never reuse or overwrite it.
    const active = join(dir, 'active')
    try {
      await rename(
        active,
        join(dir, 'interrupted-' + randomBytes(8).toString('hex')),
      )
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ))
        throw error
    }

    const config = production
      ? {
          root: source,
          project: digest(source),
          pin,
          metadata: manifestMetadata(pin),
          production: production === true ? {} : production,
        }
      : sandbox
        ? {
            root: sandbox.root,
            project: digest(sandbox.root),
            pin: sandbox.pin,
            metadata: {},
          }
        : (staged = await stageProject(active, source, pin)).config
    if (codex && !staged?.run.block) throw Error('仅阻塞阶段可委派 Codex 复核')
    if (workspace && !production) throw Error('工作区需要正式绘图模式')
    const workspacePath = workspace && join(work, workspace.name)
    if (workspacePath)
      await mkdir(workspacePath, { recursive: true, mode: 0o700 })
    await save(
      'projects',
      workspace
        ? workspace.pins.map((item) => ({
            ...config,
            source,
            pin: item,
            workspacePath,
            roles,
            metadata: manifestMetadata(item),
            keyHash: digest(key),
          }))
        : [{ ...config, source, keyHash: digest(key) }],
    )
    await save('team', loadTeam(roles, source, pin))
    console.log(
      production
        ? '绘图工作区 · 正式出图，人工确认后会写入项目'
        : '绘图工作区 · 只读审阅',
      pin.packVersion,
    )
    console.log(
      mainCodex
        ? '主模型 Codex · 使用本机 ChatGPT 账号额度'
        : testKey
          ? '本地模型测试'
          : apiKey
            ? 'DeepSeek 按量计费，请检查余额。'
            : '未设置 DEEPSEEK_API_KEY，可使用只读面板。',
    )
    if (codex) console.log('Codex 复核消耗本机 ChatGPT 账号额度。')
    child = spawn(
      process.execPath,
      [bin, '--profile', 'web', '--no-open', '--port', '0'],
      {
        cwd: work,
        stdio,
        env: {
          PATH: process.env.PATH,
          LANG: 'zh_CN.UTF-8',
          HOME: home,
          DSH_HOME: home,
          DSH_REVIEW: dir,
          ...(workspace
            ? {
                DSH_DRAWING_WORKSPACE: workspacePath,
                DSH_WORKSPACE_FILE: workspace.file,
              }
            : {}),
          ...(production ? { DSH_DRAWING_PRODUCTION: '1' } : {}),
          ...providerEnvironment(selected, codex, apiKey),
          ...(trace ? { DSH_DRAWING_TEST_TRACE: trace } : {}),
          ...(testKey ? { DRAWING_TEST_KEY: testKey } : {}),
          ...(sandbox
            ? { DSH_DRAWING_TEST_RUN: '1', TMPDIR: process.env.TMPDIR }
            : {}),
        },
      },
    )
    done = new Promise<[number | null, NodeJS.Signals | null]>(
      (resolve, reject) => {
        const web = child
        if (!web) return reject(Error('Web 未启动'))
        web.once('error', reject)
        web.once('exit', (code, signal) => resolve([code, signal]))
      },
    )
    return { child, done, stop, close, key, staged }
  } catch (err) {
    await close()
    throw err
  }
}

export async function serve(app: Application) {
  console.log('审阅码', app.key)
  process.once('SIGINT', app.stop)
  process.once('SIGTERM', app.stop)
  try {
    const [code, signal] = await app.done
    if (
      (code && code !== 143) ||
      (signal && !['SIGINT', 'SIGTERM'].includes(signal))
    )
      throw Error('Web exited unexpectedly')
  } finally {
    process.off('SIGINT', app.stop)
    process.off('SIGTERM', app.stop)
    await app.close()
  }
}
export async function launch(
  options: Omit<LaunchOptions, 'pin'> & { pinFile?: string },
) {
  if (!options.pinFile) throw Error('请提供 --pin <Run 配置文件>')
  const pin = JSON.parse(await readFile(resolve(options.pinFile), 'utf8'))
  return serve(
    await openProject({
      ...options,
      pin,
      testKey: process.env.DRAWING_TEST_KEY,
    }),
  )
}

// Connection credentials exist only for the lifetime of this host.
export function exposeConnection(app: Application, directory: string) {
  if (!app.child.stdout || !app.child.stderr) throw Error('Web 日志通道未就绪')
  const file = join(directory, 'connection.json')
  let buffer = '',
    ready = false
  const watch = (chunk: Buffer) => {
    if (ready) return
    buffer = (buffer + chunk).slice(-4096)
    const url = buffer.match(
      /http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+(?=\s)/,
    )?.[0]
    if (!url) return
    ready = true
    const tmp = file + '.' + process.pid
    writeFileSync(
      tmp,
      JSON.stringify({ pid: process.pid, url, key: app.key }),
      { mode: 0o600, flag: 'wx' },
    )
    renameSync(tmp, file)
    console.log('以后可运行 pnpm web:open 打开当前服务')
  }
  app.child.stdout.on('data', watch).pipe(process.stdout)
  app.child.stderr.on('data', watch).pipe(process.stderr)
  app.child.once('exit', () => {
    if (ready) rmSync(file, { force: true })
  })
}

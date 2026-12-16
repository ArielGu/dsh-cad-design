import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { z } from 'zod'
import type { AnalysisRequest, HarnessOptions } from './harness.ts'

const worker = realpathSync(
  fileURLToPath(new URL('./worker.mjs', import.meta.url)),
)
const frame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('progress'), text: z.string().max(300) }),
  z.object({ type: z.literal('result'), text: z.string().max(500000) }),
  z.object({ type: z.literal('error') }),
  z.object({ type: z.literal('cancel'), id: z.string() }),
  z.object({
    type: z.literal('ask'),
    id: z.string(),
    questions: z
      .array(
        z.object({
          id: z.string(),
          question: z.string(),
          isSecret: z.boolean(),
          options: z
            .array(z.object({ label: z.string(), description: z.string() }))
            .nullable(),
        }),
      )
      .max(24),
  }),
])
type Config = { root: string; sdk: string; provider: string; model: string }
const literal = (s: string) => JSON.stringify(s)
export function policy(root: string, sdk: string) {
  // The runtime only gets its own data tree. Never grant the parent drawing directory.
  return `(version 1)
 (allow default)
 (deny file-read-data file-write*)
 (allow file-read-data (literal "/") (subpath "/System") (subpath "/usr") (subpath "/bin")
 (subpath "/Library/Apple") (subpath "/private/etc") (subpath "/dev")
 (literal ${literal(process.execPath)}) (literal ${literal(worker)}) (subpath ${literal(sdk)}))
 (allow file-read-data file-write* (subpath ${literal(root)}) (literal "/dev/null"))
 (deny process-exec)
 (allow process-exec (literal ${literal(process.execPath)}))
 `
}
function invoke(
  c: Config,
  request?: AnalysisRequest,
  signal = request?.signal,
): Promise<string> {
  return new Promise((accept, reject) => {
    if (signal?.aborted) return reject(Error('已停止'))
    const { root, sdk } = c
    const work = join(root, 'work')
    const child = spawn(
      '/usr/bin/sandbox-exec',
      ['-p', policy(root, sdk), process.execPath, worker],
      {
        detached: true,
        cwd: work,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: {
          HOME: root,
          TMPDIR: join(root, 'tmp'),
          PATH: '/usr/bin:/bin',
          LANG: 'en_US.UTF-8',
        },
      },
    )
    let answer: string | undefined
    const pending = new Map<string, AbortController>()
    function terminate() {
      if (child.pid)
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
    }
    const timeout = setTimeout(terminate, request ? 600000 : 90000)
    signal?.addEventListener('abort', terminate, { once: true })
    child.on('error', () => {
      terminate()
      reject(Error('无法启动分析进程'))
    })
    child.once('close', (code) => {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', terminate)
      for (const controller of pending.values()) controller.abort()
      if (code === 0 && answer !== undefined && !signal?.aborted) accept(answer)
      else reject(Error('分析进程已退出'))
    })
    child.on('message', (raw) => {
      const parsed = frame.safeParse(raw)
      if (!parsed.success) return terminate()
      const m = parsed.data
      if (m.type === 'error') return terminate()
      if (m.type === 'result') {
        answer = m.text
        return
      }
      if (!request) return
      if (m.type === 'progress') request.progress(m.text)
      if (m.type === 'cancel') pending.get(m.id)?.abort()
      if (m.type === 'ask') {
        const controller = new AbortController()
        pending.set(m.id, controller)
        void request
          .ask(m.questions, controller.signal)
          .then((answers) => {
            pending.delete(m.id)
            if (child.connected && !controller.signal.aborted)
              child.send({ id: m.id, answers })
          })
          .catch(terminate)
      }
    })
    child.send({
      ...c,
      sessionId: request?.sessionId,
      resume: request?.resume,
      text: request?.text,
    })
  })
}

// Opt in one project explicitly. Configuration errors cannot disable Codex.
export function configuredHarness(
  project: { id: string; path: string },
  env = process.env,
): HarnessOptions | undefined {
  const {
    DSH_HARNESS_PROJECT,
    DSH_HARNESS_SDK = fileURLToPath(
      new URL('../../../../../tools/harness/', import.meta.url),
    ),
    DSH_HARNESS_MODEL,
    DSH_HARNESS_PROVIDER,
  } = env
  if (!DSH_HARNESS_PROJECT || resolve(DSH_HARNESS_PROJECT) !== project.path)
    return
  const base = join(homedir(), '.local', 'share', 'dsh-ai-design', project.id)
  const model = DSH_HARNESS_MODEL || '',
    provider = DSH_HARNESS_PROVIDER || ''
  let config: Config | undefined
  return {
    model,
    provider,
    history: join(base, 'history.json'),
    async probe(signal) {
      if (
        process.platform !== 'darwin' ||
        !DSH_HARNESS_SDK ||
        !model ||
        !provider
      )
        throw Error('配置不完整')
      const sdk = realpathSync(join(DSH_HARNESS_SDK, 'node_modules'))
      for (const pkg of ['dsh', 'dsh-sdk-client']) {
        const manifest = JSON.parse(
          readFileSync(join(sdk, '@deepseek-ai', pkg, 'package.json'), 'utf8'),
        )
        if (manifest.version !== '0.3.0-rc.2') throw Error('SDK 版本不匹配')
      }
      const root = join(base, 'runtime')
      if (
        [root, sdk].some(
          (dir) =>
            dir === project.path ||
            dir.startsWith(project.path + sep) ||
            project.path.startsWith(dir + sep),
        )
      )
        throw Error('隔离目录错误')
      for (const name of ['work', 'tmp', 'home'])
        mkdirSync(join(root, name), { recursive: true, mode: 0o700 })
      if (realpathSync(root) !== root) throw Error('隔离目录错误')
      if (
        !existsSync(join(root, 'route.yml')) &&
        !existsSync(join(root, 'api-key'))
      )
        throw Error('尚未配置分析模型')
      const target = { root, sdk, provider, model }
      await invoke(target, undefined, signal)
      config = target
    },
    async run(request) {
      if (!config) throw Error('分析未启动')
      return invoke(config, request)
    },
  }
}

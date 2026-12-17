import { execFileSync } from 'node:child_process'
import { readFile, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  selectProvider,
  workspaceDirectory,
} from '../bundles/dsh-ai-design/src/providers/selection.ts'
import release from '../releases/current.json' with { type: 'json' }

export async function residentConnection(
  base = resolve('.dsh'),
  provider = selectProvider(),
) {
  const dir = workspaceDirectory(base, provider)
  const file = join(dir, 'connection.json')
  const info = await lstat(file).catch(() => null)
  if (!info?.isFile() || info.mode & 0o077 || info.uid !== process.getuid())
    return
  try {
    const { url, key, pid } = JSON.parse(await readFile(file, 'utf8'))
    if (
      !/^http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+$/.test(url) ||
      !/^[a-f0-9]{48}$/.test(key) ||
      !Number.isSafeInteger(pid) ||
      pid < 1
    )
      return
    process.kill(pid, 0)
    const home = join(dir, 'home')
    // Early Codex profiles predate the provider marker.
    const active = await readFile(join(home, 'drawing-provider'), 'utf8').catch(
      (error) => {
        if (error.code === 'ENOENT') return 'codex'
        throw error
      },
    )
    if (active !== provider) return
    const { version } = JSON.parse(
      await readFile(
        join(home, 'profiles/web/node_modules/dsh-ai-design/package.json'),
        'utf8',
      ),
    )
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(2000),
    })
    await response.body?.cancel()
    if (response.status !== 303 || response.headers.get('location') !== './')
      return
    return { url, key, pid, version }
  } catch {
    // Ignore stale, incomplete or unreachable connection records.
    return
  }
}

export async function openResident() {
  const connection = await residentConnection()
  if (!connection) return false
  const { url, key, pid, version } = connection
  console.log('绘图工作台已运行，复用现有服务', version, 'PID', pid)
  if (release.file !== 'dsh-ai-design-' + version + '.tgz') {
    console.log(
      `默认发行包为 ${release.file}。如需切换，请先停止原服务，再运行 pnpm start。`,
    )
  }
  if (process.platform === 'darwin') {
    try {
      execFileSync('open', [url], { stdio: 'ignore' })
    } catch {
      console.log('请在本机浏览器打开', url)
    }
  } else console.log(url)
  console.log('在右侧绘图工作区输入本次审阅码', key)
  return true
}
if (import.meta.main && !(await openResident())) {
  console.error(
    '未找到当前模型可用的绘图服务，请检查启动终端或运行 pnpm start。',
  )
  process.exitCode = 1
}

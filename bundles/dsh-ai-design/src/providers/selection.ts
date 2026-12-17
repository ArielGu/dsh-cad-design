import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function selectProvider(
  value = process.env.DSH_MODEL_PROVIDER ?? 'codex',
  testKey?: string,
) {
  if (value !== 'codex' && value !== 'deepseek')
    throw Error('DSH_MODEL_PROVIDER 仅支持 codex 或 deepseek')
  return testKey ? 'test' : value
}
export type Provider = ReturnType<typeof selectProvider>

// Keep the original Codex workspace so existing Run bindings survive upgrades.
export function workspaceDirectory(base: string, provider: Provider) {
  return join(
    base,
    provider === 'codex' ? 'application' : 'application-' + provider,
  )
}

export function providerEnvironment(
  provider: Provider,
  delegate: boolean,
  apiKey?: string,
) {
  const account = process.env.CODEX_HOME || join(homedir(), '.codex')
  return {
    ...(provider === 'codex'
      ? { DSH_MAIN_CODEX_HOME: account }
      : provider === 'deepseek' && apiKey
        ? { DEEPSEEK_API_KEY: apiKey }
        : {}),
    ...(delegate ? { DSH_CODEX_HOME: account } : {}),
  }
}

// Standalone launchers may supply a fixed DSH home. Never reuse its history
// with another provider, even if the calling process bypasses scripts/start.
export async function bindProvider(home: string, provider: Provider) {
  const path = join(home, 'drawing-provider')
  try {
    await writeFile(path, provider, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST'))
      throw error
    if ((await readFile(path, 'utf8')) !== provider)
      throw Error('此 DSH Profile 已绑定其他模型 Provider，请使用独立目录')
  }
}

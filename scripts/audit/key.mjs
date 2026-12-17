import { readFile } from 'node:fs/promises'
export async function accountKey() {
  const key =
    process.env.DEEPSEEK_API_KEY ||
    (
      await readFile('.env', 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return ''
        throw error
      })
    ).match(/^DEEPSEEK[-_]API[-_]KEY\s*[:=]\s*(\S+)\s*$/m)?.[1]
  if (!key) throw Error('Missing DEEPSEEK_API_KEY')

  return key
}

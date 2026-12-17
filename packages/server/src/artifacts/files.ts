import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { DrawingFile } from '@dsh/shared/types/workflow'

export const digest = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex')
export async function safeFile(root: string, path: string) {
  const absolute = resolve(root, path)
  if (
    !absolute.startsWith(root + sep) ||
    (await realpath(absolute)) !== absolute
  )
    throw Error('文件路径无效')
  const info = await stat(absolute)
  if (!info.isFile()) throw Error('文件不可用')
  return { absolute, size: info.size }
}
export async function verified(
  root: string,
  file: Pick<DrawingFile, 'issue' | 'path' | 'bytes' | 'sha256'>,
) {
  if (file.issue) throw Error(file.issue)
  const { absolute, size } = await safeFile(root, file.path)
  if (size !== file.bytes || size > 256 * 1024 * 1024)
    throw Error('文件大小变化或超过 256 MB')
  const data = await readFile(absolute)
  if (digest(data) !== file.sha256) throw Error('文件校验失败，请刷新工作流')
  return data
}

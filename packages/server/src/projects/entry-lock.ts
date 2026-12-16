import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// A transaction holds an OS lock until shutdown, including abnormal process exit.
// Keep this database separate from both hosts' history and project files.
export function lockEntry(
  entry: 'legacy' | 'review',
  dir = join(homedir(), '.local/share/dsh-ai-design'),
) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir, 'entry-lock.sqlite'))
  try {
    // Separate legacy ports may coexist. A review host needs exclusive access.
    db.exec(
      entry === 'legacy'
        ? 'BEGIN; SELECT count(*) FROM sqlite_schema'
        : 'BEGIN EXCLUSIVE',
    )
  } catch (error) {
    db.close()
    if ((error as { errcode?: number }).errcode === 5)
      throw Error('绘图工作台已运行，请先关闭原入口', { cause: error })
    throw error
  }
  return () => db.close()
}

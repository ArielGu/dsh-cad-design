import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { digest } from '@dsh/server'

// Codex Desktop and the CLI can report the same source for different creators.
// Keep ownership outside the drawing project and never modify Codex history.
export class ThreadIndex {
  private readonly file: string
  constructor(
    cwd: string,
    base = join(homedir(), '.local/share/dsh-ai-design'),
  ) {
    this.file = join(base, digest(cwd).slice(0, 16), 'codex-threads.txt')
  }

  ids(): Set<string> {
    try {
      return new Set(
        readFileSync(this.file, 'utf8').split('\n').filter(Boolean),
      )
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set()
      throw error
    }
  }

  record(id: string) {
    if (!id || /[\r\n]/.test(id)) throw Error('会话标识无效')
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    appendFileSync(this.file, id + '\n', { mode: 0o600 })
  }
}

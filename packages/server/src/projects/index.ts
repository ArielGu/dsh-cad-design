import { realpathSync, statSync } from 'node:fs'
import { basename, delimiter } from 'node:path'
import { createHash } from 'node:crypto'
export function projects(
  paths = process.env.DSH_PROJECTS || '../store-drawing-agent-project',
) {
  return [
    ...new Set(
      paths
        .split(delimiter)
        .filter(Boolean)
        .map((p) => realpathSync(p)),
    ),
  ].map((path) => {
    if (!statSync(path).isDirectory()) throw Error('项目目录无效')
    return {
      name: basename(path),
      path,
      id: createHash('sha256').update(path).digest('hex').slice(0, 16),
    }
  })
}

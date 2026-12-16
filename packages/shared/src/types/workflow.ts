export type DrawingFile = {
  id: string
  slot: string
  name: string
  path: string
  bytes: number
  sha256: string
  format: string
  stage?: string
  group: 'input' | 'output' | 'final'
  revision?: string
  issue?: string
}
export type Stage = {
  id: string
  status: string
  human: boolean
  depends: string[]
  issue?: string
}
export type Run = {
  key: string
  task: string
  store: string
  id: string
  drawing: string
  status: string
  updated: string
  packVersion?: string
  block?: { stage: string; code: string; kind?: string }
  version: string
  stages: Stage[]
  files: DrawingFile[]
  issue?: string
}
export type Catalog = { runs: Run[]; tasks: string[]; warnings: string[] }
export function focusStage(run: Run) {
  if (
    ['completed', 'abandoned', 'superseded', 'closed', 'cancelled'].includes(
      run.status,
    )
  )
    return
  return (
    run.stages.find((s) => s.id === run.block?.stage) ??
    run.stages.find(
      (s) =>
        s.issue ||
        [
          'running',
          'in_progress',
          'failed',
          'blocked',
          'waiting_review',
          'awaiting_review',
        ].includes(s.status),
    ) ??
    run.stages.find(
      (s) =>
        s.status !== 'completed' &&
        s.depends.every((d) =>
          run.stages.some((i) => i.id === d && i.status === 'completed'),
        ),
    )
  )
}
export function matchRun(runs: Run[], texts: string[]) {
  const tokens = new Set(
    texts.flatMap((text) => text.split(/[^\p{L}\p{N}_.-]+/u)),
  )
  const matches = runs.filter((r) => tokens.has(r.id))

  return matches.length === 1 ? matches[0] : undefined
}

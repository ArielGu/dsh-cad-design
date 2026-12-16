import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import type { ModelListResponse } from './protocol/v2/ModelListResponse'
import type { Model } from './protocol/v2/Model'
import type { CodexAdapter } from './adapter.ts'

type CatalogEntry = Pick<Model, 'model' | 'supportedReasoningEfforts'>

export function resolveProfile(
  name: string,
  source: string,
  models: CatalogEntry[],
) {
  const profile = parse(source)
  const {
    model,
    model_reasoning_effort: effort,
    developer_instructions: instructions,
  } = profile
  if (
    profile.name !== name ||
    typeof instructions !== 'string' ||
    !instructions.trim() ||
    typeof model !== 'string' ||
    !model ||
    typeof effort !== 'string'
  ) {
    throw new Error('Invalid project profile: ' + name)
  }
  const entry =
    models.find((m) => m.model === model) ??
    models.find((m) => m.model === model.replace(/^openai\./, ''))
  if (!entry) throw new Error(name + ': model unavailable: ' + model)
  if (
    !entry.supportedReasoningEfforts.some((e) => e.reasoningEffort === effort)
  )
    throw new Error(name + ': unsupported reasoning effort: ' + effort)
  return { name, model: entry.model, effort, instructions }
}

export async function loadProjectAgent(
  client: CodexAdapter,
  cwd: string,
  name: string,
) {
  if (!/^[a-z][a-z0-9_-]*$/.test(name)) throw new Error('Invalid agent name')
  const source = await readFile(
    join(cwd, '.codex', 'agents', name + '.toml'),
    'utf8',
  )
  const models: CatalogEntry[] = []
  let cursor: string | null = null
  do {
    const page: ModelListResponse = await client.request('model/list', {
      includeHidden: true,
      cursor,
    })
    models.push(...page.data)
    cursor = page.nextCursor
  } while (cursor)
  return resolveProfile(name, source, models)
}

export function delegation(
  profile: Awaited<ReturnType<typeof loadProjectAgent>>,
  task: string,
) {
  return {
    task_name: profile.name,
    fork_turns: 'none',
    model: profile.model,
    reasoning_effort: profile.effort,
    message: profile.instructions + '\n' + task,
  }
}

// Start an isolated DSH-managed thread. Native agentRole remains server-owned.
export async function startProjectAgent(
  client: CodexAdapter,
  cwd: string,
  name: string,
) {
  const profile = await loadProjectAgent(client, cwd, name)
  const result = await client.request('thread/start', {
    cwd,
    model: profile.model,
    config: { model_reasoning_effort: profile.effort },
    developerInstructions: profile.instructions,
    ephemeral: true,
    sandbox: 'read-only',
    approvalPolicy: 'never',
  })
  if (
    result.model !== profile.model ||
    result.reasoningEffort !== profile.effort
  )
    throw new Error(
      name +
        ': unexpected runtime settings ' +
        result.model +
        ' / ' +
        result.reasoningEffort,
    )
  return { ...result, projectRole: name }
}

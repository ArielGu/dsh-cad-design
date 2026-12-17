import { realpathSync } from 'node:fs'
import historical from '../../../configs/projects/tanshili.json' with { type: 'json' }
import original from '../ceiling-layout/project.json' with { type: 'json' }
import evidence from '../../../docs/ai/h9-evidence.json' with { type: 'json' }
const { source, ...old } = historical
const { task, store, run, drawing, pack, packVersion, packHash } = original
const live = {
  task,
  store,
  run,
  drawing,
  pack,
  packVersion,
  packHash,
  version: evidence.version,
}
const roles = realpathSync('../store-drawing-agent-project')
export const projects = [
  { source: roles, roles, pin: live },
  { source: realpathSync(source), roles, pin: old },
]

import { stageProject as stage } from '../../../bundles/dsh-ai-design/src/project/snapshot.ts'
import config from '../../../configs/projects/tanshili.json' with { type: 'json' }
const { source, ...baseline } = config
export const manifest =
  '.codex/tasks/' + baseline.task + '/runs/' + baseline.run + '/manifest.yaml'
export function stageProject(target, sourceRoot = source, pin = baseline) {
  return stage(target, sourceRoot, pin)
}

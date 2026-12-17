#!/bin/bash
# From the app root, create a private one-shot acceptance directory.
set -euo pipefail
umask 077
app=$(pwd -P)
base="$app/.h9"
project="$base/store-drawing-agent-project"
src="$app/../store-drawing-agent-project"
pin() { node -p "require('./tests/acceptance/ceiling-layout/project.json').$1"; }
commit=$(pin commit)
bundle=$(pin bundle)
task=".codex/tasks/$(pin task)"
run="$task/runs/$(pin run)"
store=$(pin store)
node --input-type=module <<'JS'
import {readFile} from 'node:fs/promises'
import {digest} from '@dsh/server'
import pin from './tests/acceptance/ceiling-layout/project.json' with {type:'json'}
import assert from 'node:assert/strict'
assert.equal(digest(await readFile('../store-drawing-agent-project/.codex/tasks/'+pin.task+'/runs/'+pin.run+'/manifest.yaml')),pin.version,'Active Run has moved. Do not replay H9.')
JS
mkdir "$base"
mkdir "$project" "$base/runtime"
cp releases/{manage.mjs,package.json,package-lock.json,dsh-ai-design-0.4.0.tgz} "$base/runtime/"
(
 cd "$base/runtime"
 npm ci --ignore-scripts --no-audit --no-fund --prefer-offline
 node manage.mjs install dsh-ai-design-0.4.0.tgz "$bundle"
)
(
 cd "$src"
 git archive "$commit" -- AGENTS.md .codex/agents .codex/config.toml core_skills agents domain_skill_packs knowledge_base schemas tests tools uv.toml pyproject.toml uv.lock | tar -x -C "$project"
 patch -d "$project" -p1 < "$app/tests/acceptance/ceiling-layout/fixture-continuity.patch"
 for item in "$task/asset-store/$store" "$task/shared/$store" "$task/task.yaml" "$run" .codex/shared-artifacts; do
   if test -e "$item"; then
     mkdir -p "$project/$(dirname "$item")"
     cp -cR "$item" "$project/$item"
   fi
 done
 cp -cR .venv "$project/"
 cp -cR .venv "$base/verified-env"
)
cd "$project"
test "$(uv cache dir)" = ".uv-cache"
cli=core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py
uv run python "$cli" inspect-run-consistency --run "$run" > ../consistency.before.json
UV_PROJECT_ENVIRONMENT="$base/verified-env" uv run python "$cli" check-release --drawing-type ceiling_layout > ../release-after-fix.json

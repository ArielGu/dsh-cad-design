#!/bin/bash
# Restore the reviewed snapshot only inside a new private exercise directory.
set -euo pipefail
umask 077
if [[ "${1:-}" == "--standalone" ]]; then
  [[ -n "${DSH_REHEARSAL_SNAPSHOT:-}" ]]
  out=$(mktemp -d "${TMPDIR:-/tmp}/drawing-delivery-XXXXXX")
else
  out=$(mktemp -d "$PWD/.dsh/production-test-XXXXXX")
fi
p="$out/project"
task=".codex/tasks/shoushiming-project"
run="$task/runs/tanshili--ceiling-layout--r0001"
# A retained pre-approval exercise can also seed a new copy.
if [[ -n "${DSH_REHEARSAL_SNAPSHOT:-}" ]]; then
  [[ "$DSH_REHEARSAL_SNAPSHOT" =~ ^production-test-[a-zA-Z0-9]{6}$ ]]
  snapshot="$PWD/.dsh/$DSH_REHEARSAL_SNAPSHOT/project"
  [[ "$(cd "$snapshot" && pwd -P)" == "$snapshot" ]]
  [[ ! -e "$snapshot/.codex/drawing-requests" && ! -e "$snapshot/.codex/stores" ]]
  cp -cR "$snapshot" "$p"
  if [[ "${1:-}" != "--standalone" ]]; then ln -s "$PWD/.dsh/node_modules" "$out/node_modules"; fi
  echo "$out"
  exit 0
fi
cp -cR .h9/store-drawing-agent-project "$p"
# The restored manifest predates these three timeline files.
mv "$p/$run/logs/orchestration/"{approve_target_ceiling_design,apply_target_ceiling_layout,review_final_ceiling_layout}.timeline.yaml "$out/"
mv "$p/.codex/stores" "$out/previous-stores"
mv "$p/$run/handoffs/h9-coordinator" "$out/previous-handoffs"
mv "$p/$run/checkpoints" "$out/previous-checkpoints"
mv "$p/$run/artifacts/target/h9-a7b923deb20b5f9e" "$out/previous-output"
cp .h9/before-install/manifest.yaml "$p/$run/manifest.yaml"
cp .h9/before-install/task.yaml "$p/$task/task.yaml"
ln -s "$PWD/.dsh/node_modules" "$out/node_modules"
echo "$out"

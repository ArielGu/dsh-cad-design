"""Pinned project adapter. The host supplies all paths, never model arguments."""
import hashlib
import json
from pathlib import Path
import os
import subprocess
import runpy
import sys
import yaml

root = Path.cwd()
run, version, asset_root, script, *args = sys.argv[1:]
run = root / run

def require(ok, message):
    if not ok:
        raise ValueError(message)

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def local(path):
    path = root / path
    require(path.resolve() == path and path.is_relative_to(root), "foreign project path")
    return path

manifest = local(run / "manifest.yaml")
require(sha(manifest) == version, "stale version")
m = yaml.safe_load(manifest.read_bytes())
pack = m["run"]["domain_skill_pack"]
require(pack == "ceiling_layout_pack", "unsupported Pack")
directory = local(Path("domain_skill_packs") / pack)
cli = local("core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py")
sys.path.insert(0, str(cli.parent))
import release_guard
frozen = release_guard.require_frozen_execution(root, m)
require(frozen, "unverified production execution")
policy = yaml.safe_load((directory / 'manifest.yaml').read_bytes())['production_safety']
execution_only = (policy.get('package_release_scope') == 'explicit_repair_validation_only'
                  and m['workflow_contract']['production_safety'].get('package_release_scope')
                  == policy['package_release_scope'] and not asset_root)
proof = ({"kind": "frozen_execution", "fingerprint": frozen["fingerprint"],
          "manifest_sha256": m["run"]["domain_skill_pack_manifest_sha256"]}
         if execution_only else release_guard.require_release(root, pack))
require(proof, "unverified production release")
require(sha(directory / "manifest.yaml") == m["run"]["domain_skill_pack_manifest_sha256"], "Pack changed")
if script == "verify":
    print(json.dumps(proof))
    sys.exit(0)

stage = next((s["id"] for s in m["stages"] if s["status"] != "completed"), None)
target = local(script)
if execution_only and stage and target != cli:
    import knowledge_binding
    dispatch = json.loads(subprocess.check_output([
        sys.executable, str(cli), 'stage-knowledge', '--project-root', '.',
        '--run', str(run), '--stage', stage
    ]))['environment']
    require(set(dispatch) == set(knowledge_binding.DISPATCH_KEYS)
            and dispatch['STORE_DRAWING_STAGE'] == stage
            and Path(dispatch['STORE_DRAWING_RUN']) == run, "invalid dispatch")
    os.environ.update(dispatch)
if target == cli:
    if args[0] in ("accept-review", "finalize-stage"):
        require(args[args.index("--stage")+1] == stage, "wrong stage")
        release_guard.require_stage(root, m, stage)
    else:
        require(args[0] == "inspect-run-consistency", "unsupported command")
else:
    registry = yaml.safe_load((directory / "manifest.yaml").read_bytes())["command_registry"]
    allowed = {"target_ceiling_application": "apply_target_ceiling_layout",
               "final_ceiling_review": "review_final_ceiling_layout"}
    require(stage in allowed.values() and any(
        stage == sid and directory / registry[key]["implementation"] == target
        for key, sid in allowed.items()), "wrong route")
    release_guard.require_stage(root, m, stage)
    # An isolated release can refer to an absolute DXF in the owning asset tree.
    # Only a host-selected, identical reader and byte-identical input are allowed.
    if asset_root:
        origin = Path(asset_root)
        ref = m["accepted_artifacts"]["target-design-cad"]
        path = local(ref["path"])
        require(sha(path) == ref["sha256"], "CAD changed")
        cad = json.loads(path.read_bytes())["source"]
        source = next(item for item in m["inputs"] if item["role"] == "target-floor-plan-source")
        asset = origin / source["path"]
        require(asset.resolve() == asset == Path(cad["path"]) and asset.is_relative_to(origin), "foreign asset")
        require(sha(asset) == sha(local(source["path"])) == cad["sha256"] == source["sha256"], "DXF changed")
        reader = Path("core_skills/recognize-store-spaces/scripts/native_contour.py")
        require((origin/reader).resolve() == origin/reader and sha(origin/reader) == sha(local(reader)), "reader changed")
        sys.path.insert(0, str((origin/reader).parent))
        import native_contour
        sys.path.pop(0)
        require(native_contour.ROOT == origin, "unexpected reader")
    sys.path.insert(0, str(directory / "scripts"))

sys.path.insert(0, str(target.parent))
sys.argv = [str(target), *args]
runpy.run_path(str(target), run_name="__main__")

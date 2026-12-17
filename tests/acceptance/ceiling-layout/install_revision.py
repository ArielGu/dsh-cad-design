"""Install a completed orchestrator revision verbatim, under the project's locks.

This is a one-shot transfer of the same Run between its pinned release and
the active project. Never generate, merge or edit manifest or handoff fields.
"""
from contextlib import ExitStack
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

import yaml

app = Path(__file__).resolve().parents[3]
pin = json.loads((app / "tests/acceptance/ceiling-layout/project.json").read_text())
base = app / ".h9"
released = base / "store-drawing-agent-project"
current = Path.cwd()
task = Path(".codex/tasks") / pin["task"]
run = task / "runs" / pin["run"]
manifest = run / "manifest.yaml"
index = task / "task.yaml"
prefix = pin["candidate"][:16]
stages = ("approve_target_ceiling_design", "apply_target_ceiling_layout", "review_final_ceiling_layout")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load(path):
    return yaml.safe_load(path.read_bytes())


def checked(root, ref):
    path = root / ref["path"]
    require(path.is_relative_to(root) and path == path.resolve() and path.is_file(), "Unsafe reference")
    require(sha(path) == ref["sha256"], f"Changed evidence {path.name}")
    return path


def validate():
    before = load(current / manifest)
    after = load(released / manifest)
    require(sha(current / manifest) == pin["version"], "Live run moved")
    require(sha(released / manifest) == sys.argv[1], "Unexpected release manifest")
    require(after["run"]["status"] == "completed" and after["run"]["run_id"] == pin["run"], "Not complete")
    require(after["task"] == before["task"] and after["inputs"] == before["inputs"], "Input drift")
    require(after["workflow_contract"] == before["workflow_contract"], "Contract drift")
    require(after["stages"][:4] == before["stages"][:4], "Upstream drift")
    require([s["id"] for s in after["stages"][4:]] == list(stages), "Unexpected stage graph")
    require(all(s["status"] == "completed" for s in after["stages"]), "Incomplete handoffs")
    require(len(after["confirmations"]) == 1 and after["confirmations"][0]["review_input"]["sha256"] == pin["review"], "Decision mismatch")
    require(after["accepted_artifacts"]["target-ceiling-design-package"]["sha256"] == pin["candidate"], "Candidate mismatch")
    require(load(base / "consistency.after.json")["status"] == "pass", "Inconsistent revision")
    require(load(base / "release-after-fix.json")["status"] == "pass", "Unverified release")
    for ref in [*before["inputs"], *before["accepted_artifacts"].values()]:
        checked(current, ref)
    for s in before["stages"][:4]:
        checked(current, {"path": s["handoff"], "sha256": s["handoff_sha256"]})
    for ref in after["accepted_artifacts"].values():
        checked(released, ref)
    group = Path(".codex/stores") / pin["store"] / "deliverables"
    ref = load(released / group / "index.yaml")["drawings"][pin["drawing"]]
    receipt = load(checked(released, ref))
    require(receipt["run_id"] == pin["run"] and receipt["handoff_sha256"] == after["stages"][5]["handoff_sha256"], "Delivery mismatch")
    require(not (current / group / "index.yaml").exists(), "Live delivery index already exists")
    for key, item in receipt["files"].items():
        checked(released, item)
        require(after["accepted_artifacts"][key]["sha256"] == item["sha256"], "Published file drift")
    review = load(checked(released, receipt["files"]["final-ceiling-layout-review"]))
    require(review["status"] == "pass" and review["summary"]["blocking_finding_count"] == 0 and all(review["checks"].values()), "Review failed")
    # Only the target run and the task timestamp may differ in the generated index.
    old, new = load(current / index), load(released / index)
    for doc in [old, new]:
        doc["task"].pop("updated_at", None)
        record, = [r for r in doc["stores"][pin["store"]]["runs"] if r["run_id"] == pin["run"]]
        require(record.pop("status") == ("running" if doc is old else "completed"), "Task status mismatch")
        record.pop("updated_at", None)
    require(old == new, "Concurrent task update")
    paths = []
    for s in after["stages"][4:]:
        handoff = checked(released, {"path": s["handoff"], "sha256": s["handoff_sha256"]})
        require(handoff.parent == released / run / "handoffs/h9-coordinator", "Unexpected handoff")
        paths.extend([handoff.relative_to(released), run / "logs/orchestration" / (s["id"] + ".timeline.yaml")])
    paths.append(run / "checkpoints" / f"{stages[0]}.{pin['review'][:12]}.user-h9-{prefix}.accept.json")
    paths.append(run / "artifacts/target" / ("h9-" + prefix))
    for path in paths:
        require((released / path).exists() and (released / path).resolve() == released / path, "Missing revision file")
        require((current / path).resolve() == current / path and not (current / path).exists(), "Existing or linked destination")
    return paths


def install():
    require(current == (app.parent / "store-drawing-agent-project").resolve(), "Wrong project")
    require(len(sys.argv) in (2, 3), "Expected the completed Run digest")
    with ExitStack() as stack:
        for root in [released, current]:
            for path in [run / ".orchestrator.lock", run / ".orchestration-events.lock", task / ".task.lock"]:
                stream = stack.enter_context((root / path).open("r+"))
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        paths = validate()
        print("Validated revision", sys.argv[1])
        if sys.argv[2:] != ["--install"]:
            return
        backup = base / "before-install"
        backup.mkdir(mode=0o700)
        for path in (manifest, index):
            shutil.copy2(current / path, backup / path.name)
        with tempfile.TemporaryDirectory(dir=current / run) as temp, ExitStack() as rollback:
            for path in [*paths, manifest, index]:
                src, dst = released / path, current / path
                staged = Path(temp) / path.name
                if src.is_dir():
                    require(all(f.is_file() and not f.is_symlink() for f in src.iterdir()), "Invalid artifact directory")
                    shutil.copytree(src, staged)
                else:
                    shutil.copy2(src, staged)
                    require(sha(src) == sha(staged), "Transfer failed")
                dst.parent.mkdir(parents=True, exist_ok=True)
                if path in (manifest, index):
                    require(sha(dst) == sha(backup / path.name), "Concurrent update")
                    os.replace(staged, dst)
                    rollback.callback(shutil.copy2, backup / path.name, dst)
                else:
                    require(not dst.exists(), "Unexpected destination")
                    staged.rename(dst)
                    rollback.callback(dst.rename, staged)
            rollback.pop_all()
        print("Installed exact orchestrator revision")


if __name__ == "__main__":
    install()

"""Run the frozen ceiling pack with its byte-identical, source-project DXF reader."""
import hashlib
import json
from pathlib import Path
import runpy
import sys

import yaml

app = Path(__file__).resolve().parents[3]
pin = json.loads((app / "tests/acceptance/ceiling-layout/project.json").read_text())
root = Path.cwd()
source = (app.parent / "store-drawing-agent-project").resolve()
if root != app / ".h9/store-drawing-agent-project":
    raise ValueError("Unexpected release root")
run = Path(".codex/tasks") / pin["task"] / "runs" / pin["run"]
manifest = yaml.safe_load((run / "manifest.yaml").read_text())
files = manifest["accepted_artifacts"]
pack = root / "domain_skill_packs" / pin["pack"]

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def require(condition, message):
    if not condition:
        raise ValueError(message)

def artifact(slot):
    ref = files[slot]
    path = root / ref["path"]
    require(path.resolve() == path and path.is_relative_to(root) and sha(path) == ref["sha256"], slot)
    return path

sys.path.insert(0, str(root / "core_skills/orchestrate-project-task/scripts"))
import release_guard
release_guard.require_release(root, pin["pack"])
continuity = root / "core_skills/connect-and-annotate-electrical-groups/scripts/fixture_continuity.py"
require(sha(continuity) == pin["continuity"], "Changed service continuity adapter")
release_guard.require_frozen_execution(root, manifest)
require(sha(pack / "manifest.yaml") == pin["packHash"], "Changed Pack")
require(sha(artifact("target-ceiling-design-package")) == pin["candidate"], "Changed design")
require(sha(artifact("ceiling-design-readiness")) == "0ae19b2666957b8dc2905e52300340ffbd935e143b85ea02d714cee601bcf530", "Changed readiness")

# The CAD record names the original store asset by absolute path. Resolve it in
# its actual owning project, with both copies and the input binding verified.
cad = json.loads(artifact("target-design-cad").read_bytes())
asset = Path(cad["source"]["path"])
store = source / ".codex/tasks" / pin["task"] / "asset-store" / pin["store"]
require(asset.resolve() == asset and asset.is_relative_to(store), "Foreign asset")
expected = next(r for r in manifest["inputs"] if r["role"] == "target-floor-plan-source")
require(asset == source / expected["path"], "Unexpected task input")
require(sha(asset) == sha(root / expected["path"]) == expected["sha256"] == cad["source"]["sha256"], "Changed DXF")
reader = Path("core_skills/recognize-store-spaces/scripts/native_contour.py")
require((source / reader).resolve() == source / reader and sha(source / reader) == sha(root / reader), "Reader changed")
sys.path.insert(0, str((source / reader).parent))
import native_contour
sys.path.pop(0)
require(Path(native_contour.__file__) == source / reader and native_contour.ROOT == source, "Reader origin")
require(native_contour.native_document(cad) is not None, "No source drawing")
sys.path.insert(0, str(pack / "scripts"))
import ceiling_contract as contract
design = artifact("target-ceiling-design-package")
review = artifact("target-ceiling-design-review")
approval = json.loads(review.read_bytes())
require(approval["human_acceptance"]["review_input"]["sha256"] == pin["review"], "Changed review")
contract.validate_acceptance(approval, design)
if sys.argv[1:] == ["verify"]:
    contract.validate_package(json.loads(design.read_bytes()))
    print(json.dumps({"status":"pass", "source":sha(asset), "reader":sha(source / reader), "candidate":sha(design), "approval":sha(review)}))
else:
    registry = yaml.safe_load((pack / "manifest.yaml").read_text())["command_registry"]
    actions = {"target_ceiling_application":"apply_target_ceiling_layout","final_ceiling_review":"review_final_ceiling_layout"}
    allowed = {pack / registry[key]["implementation"]:stage for key,stage in actions.items()}
    script = Path(sys.argv[1])
    require(script in allowed, "Unexpected command")
    release_guard.require_stage(root, manifest, allowed[script])
    require(next(s["id"] for s in manifest["stages"] if s["status"] != "completed") == allowed[script], "Stage out of order")
    sys.argv = sys.argv[1:]
    runpy.run_path(str(script), run_name="__main__")

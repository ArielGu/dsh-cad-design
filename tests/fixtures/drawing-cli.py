"""Disposable H8 contract peer. No real CAD data or network access."""
import hashlib
import json
import sys
import time
from pathlib import Path

def arg(name):
    return Path(sys.argv[sys.argv.index("--" + name) + 1])

def save(path, value):
    with path.open("x") as stream:
        json.dump(value, stream)
    return {"path": str(path), "sha256": sha(path)}

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def result(**kwargs):
    print(json.dumps(kwargs))

action = Path(__file__).stem
with open("calls", "a") as log:
    print(action, file=log)
behavior = Path("behavior").read_text()
if behavior == "sleep":
    time.sleep(60)
if behavior == "missing":
    result(status="pass")
elif action == "run_ceiling_design":
    assert str(arg("mode")) == "candidate"
    run = arg("run")
    directory = run / "artifacts/target/candidates/ceiling_design-0123456789abcdef"
    directory.mkdir(parents=True)
    passed = behavior != "blocked"
    outputs = {}
    if passed:
        outputs["design_package"] = save(directory / "package.json", {
            "schema": "target-ceiling-design-package/v2", "status": "needs_review"})
    receipt = directory / "execution.json"
    status = "pass" if passed else "blocked"
    save(receipt, dict(schema="ceiling-design-execution/v2", status=status,
         run_id=run.name, mode="candidate", outputs=outputs, promotable=passed,
         failure_kind=None if passed else "business_validation_failure"))
    result(status=status, mode="candidate", receipt=str(receipt))
    sys.exit(0 if passed else 1)
elif action == "review_target_ceiling_design":
    assert arg("visual-observation").is_file()
    status = "needs_review" if behavior == "fail-review" else "pass"
    save(arg("output"), dict(schema="target-ceiling-design-review/v2", status=status,
         design_package_sha256=sha(arg("design-package"))))
    result(status=status)
else:
    assert action == "apply_target_ceiling_layout"
    review = json.loads(arg("design-review").read_text())
    assert review["status"] == "accepted"
    assert review["design_package_sha256"] == sha(arg("design-package"))
    assert arg("base-dxf").is_file() and arg("drawing-style").is_file()
    outputs = {name: save(arg(name+"-output"), "test") for name in ("dxf", "preview")}
    save(arg("cad-output"), dict(schema="target-ceiling-cad-output/v1", status="completed", outputs=outputs))
    result(status="completed")

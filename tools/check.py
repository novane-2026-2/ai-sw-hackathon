"""Run from the repository root after installing the dependencies."""
import os
from dev import NPM, PYTHON, run

if __name__ == "__main__":
    os.environ["PYTHONUTF8"] = "1"
    run(PYTHON, "-m", "pip", "check")
    for part in ("engine", "server"):
        run(PYTHON, "-m", "unittest", "discover", "-s", part + "/tests")
    run(PYTHON, "-m", "server.ghost_api.export_contracts", "--check")
    run(PYTHON, "-m", "server.smoke")
    run(PYTHON, "-m", "server.smoke", "--real")
    for part in ("ui", "desktop"):
        for script in ("typecheck", "test", "build"):
            run(NPM, "--prefix", part, "run", script)
    if os.name == "nt":
        run("dotnet", "build", "desktop/uia-helper", "-c", "Debug")
    run(PYTHON, "tools/dev.py", "--smoke")

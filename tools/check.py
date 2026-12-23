"""Run from the repository root after installing the dependencies."""
import os

if __package__:
    from .dev import NPM, PYTHON, run
else:
    from dev import NPM, PYTHON, run


def main():
    os.environ["PYTHONUTF8"] = "1"
    run(PYTHON, "-m", "pip", "check")
    for part in ("engine", "server"):
        run(PYTHON, "-m", "unittest", "discover", "-s", part + "/tests")
    run(PYTHON, "-m", "unittest", "tools.test_dev")
    run(PYTHON, "-m", "server.ghost_api.export_contracts", "--check")
    run(PYTHON, "-m", "server.smoke")
    run(PYTHON, "-m", "server.smoke", "--real")
    # Build the UI and the Release UIA helper before any tests inspect their output.
    for script in ("typecheck", "build", "test"):
        for part in ("ui", "desktop"):
            run(NPM, "--prefix", part, "run", script)
    if os.name == "nt":
        run("dotnet", "build", "desktop/uia-helper", "-c", "Debug")
    run(NPM, "--prefix", "desktop", "run", "test:real")
    run(PYTHON, "tools/dev.py", "--smoke")
    run(PYTHON, "tools/dev.py", "--smoke-pet")


if __name__ == "__main__":
    main()

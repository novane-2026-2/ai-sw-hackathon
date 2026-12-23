"""Build the local Windows x64 installer. No publishing."""
from dev import NPM, PYTHON, ROOT, run

if __name__ == "__main__":
    run(PYTHON, "-m", "PyInstaller", "--noconfirm", "--distpath", "release",
        "--workpath", "build/py", "--specpath", "build", "--paths", ".",
        "--collect-submodules", "uvicorn",
        "--add-data", f"{ROOT / 'engine/ghost_ai/data'}:engine/ghost_ai/data",
        "--name", "ghost-service", "tools/service.py")
    run("dotnet", "publish", "desktop/uia-helper", "-c", "Release",
        "--self-contained", "true", "-r", "win-x64", "-o", "release/helper")
    run(NPM, "--prefix", "ui", "run", "build")
    run(NPM, "--prefix", "desktop", "run", "package")

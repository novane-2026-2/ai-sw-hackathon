"""Build the local Windows x64 installer. No publishing."""
import argparse

from dev import NPM, PYTHON, ROOT, run

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", action="store_true", help="Build a Windows ZIP instead of the NSIS installer")
    args = parser.parse_args()
    run(PYTHON, "-m", "PyInstaller", "--noconfirm", "--distpath", "release",
        "--workpath", "build/py", "--specpath", "build", "--paths", ".",
        "--collect-submodules", "uvicorn",
        "--add-data", f"{ROOT / 'engine/ghost_ai/data'}:engine/ghost_ai/data",
        "--name", "ghost-service", "tools/service.py")
    run("dotnet", "publish", "desktop/uia-helper", "-c", "Release",
        "--self-contained", "true", "-r", "win-x64", "-o", "release/helper")
    run(NPM, "--prefix", "ui", "run", "build")
    run(NPM, "--prefix", "desktop", "run", "package:zip" if args.zip else "package")

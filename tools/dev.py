"""Start the development UI and one Electron-owned local service."""
import argparse
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
local_node = ROOT / ".tools/node/node_modules/node/bin"
if local_node.is_dir():
    os.environ["PATH"] = str(local_node) + os.pathsep + os.environ["PATH"]
NPM = shutil.which("npm.cmd" if os.name == "nt" else "npm") or "npm"
WORKSPACE_OK = "PASS Electron + FastAPI + local engine"
PET_OK = "[ghost-smoke] OK"


def _clean(source):
    # Do not expose inherited model settings to the build, test runners or Vite.
    return {name: value for name, value in source.items()
            if not name.upper().startswith(("GHOST_", "OPENAI_"))
            and name.upper() not in {"ELECTRON_RUN_AS_NODE", "GEMINI_API_KEY", "GOOGLE_API_KEY"}}


def run(*args):
    """Shared by check.py and package_windows.py. Fail fast on any nonzero exit."""
    subprocess.run(args, cwd=ROOT, env=_clean(os.environ), check=True)


def _advisor(source):
    raw_base = source.get("GHOST_LLM_BASE_URL", "").strip()
    base = raw_base.removesuffix("/")
    model = source.get("GHOST_LLM_MODEL", "").strip()
    key = source.get("GHOST_LLM_API_KEY", "").strip()
    if model and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,179}", model):
        return {}
    if model and re.fullmatch(r"http://(?:127\.0\.0\.1|localhost|\[::1\]):11434/v1", base):
        result = {"GHOST_LLM_BASE_URL": base, "GHOST_LLM_MODEL": model}
        if source.get("GHOST_ONEWAY") == "1" and "cloud" not in model.casefold():
            result["GHOST_ONEWAY"] = "1"
        return result
    if source.get("GHOST_ENABLE_REMOTE") != "1":
        return {}
    if raw_base or key:
        if base == "https://generativelanguage.googleapis.com/v1beta/openai" and model and re.fullmatch(r"[!-~]+", key):
            return {"GHOST_ENABLE_REMOTE": "1", "GHOST_LLM_BASE_URL": base,
                    "GHOST_LLM_MODEL": model, "GHOST_LLM_API_KEY": key}
        return {}
    result = {"GHOST_ENABLE_REMOTE": "1"}
    if model:
        result["GHOST_LLM_MODEL"] = model
    openai = source.get("OPENAI_API_KEY", "").strip()
    if re.fullmatch(r"[!-~]+", openai):
        result["OPENAI_API_KEY"] = openai
    return result


def environments(source, flags):
    ui = _clean(source)
    ui["GHOST_DEV"] = "1"
    desktop = ui.copy()
    if "--smoke" in flags:
        desktop["GHOST_SMOKE"] = "1"
    elif not any(flag in flags for flag in ("--workspace", "--smoke-pet", "--setup-model")):
        desktop.update(_advisor(source))
    return ui, desktop


def launch_mode(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--workspace", action="store_true", help="Open the legacy workspace")
    group.add_argument("--smoke", action="store_true", help="Test the isolated workspace")
    group.add_argument("--smoke-pet", action="store_true", help="Test the pet using a synthetic input and real server")
    group.add_argument("--setup-model", action="store_true", help="Open Windows local model setup like the installed pet")
    args = parser.parse_args(argv)
    if args.setup_model:
        return ["--real", "--setup-model"], None
    if args.smoke_pet:
        return ["--real", "--smoke"], PET_OK
    if args.smoke:
        return ["--ghost-test"], WORKSPACE_OK
    return (["--workspace"] if args.workspace else ["--real"]), None


def wait_for_electron(electron, expected):
    passed = failed = False
    for line in electron.stdout:
        if expected is None:
            continue
        message = line.decode("utf-8", errors="replace").rstrip("\r\n")
        # The offline demo branch also emits "[ghost-smoke] OK (…)".
        # Only the exact line emitted by the selected integration test is a pass.
        if message == expected:
            passed = True
            print(message, flush=True)
        elif message.startswith(("FAIL Electron", "[ghost-smoke] FAIL")):
            failed = True
            print("Electron smoke failed", flush=True)
        elif message.startswith("stage:"):
            print(message, flush=True)
    status = electron.wait()
    print(f"Electron exit: {status}", flush=True)
    return status or int(expected is not None and (failed or not passed))


def main():
    flags, expected = launch_mode(sys.argv[1:])
    if not PYTHON.exists():
        sys.exit("Set up .venv first (see README.md).")
    env, desktop = environments(os.environ, sys.argv)
    subprocess.run([NPM, "--prefix", "desktop", "run", "build"], cwd=ROOT, check=True, env=env)
    if not (ROOT / "desktop/node_modules/electron").is_dir():
        sys.exit("Run npm --prefix desktop ci first.")
    # The Vite JS API resolves only after our own server has bound strictPort.
    script = """
      import { createServer } from 'vite';
      const server = await createServer({logLevel:'error'});
      await server.listen();
      console.log('ready');
      process.stdin.resume();
      process.stdin.on('end', async () => {await server.close(); process.exit(0)});
    """
    with subprocess.Popen(["node", "--input-type=module", "-e", script], cwd=ROOT / "ui",
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env) as vite:
        try:
            if vite.stdout.readline().strip() != b"ready":
                sys.exit("Vite failed to start. Check 127.0.0.1:5173.")
            exe = subprocess.check_output(["node", "-p", "require('electron')"],
                                          cwd=ROOT / "desktop", env=env, text=True).strip()
            with subprocess.Popen([exe, ".", *flags], cwd=ROOT / "desktop", env=desktop,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as electron:
                try:
                    return wait_for_electron(electron, expected)
                except KeyboardInterrupt:
                    if electron.poll() is None:
                        electron.terminate()
                    return 130
        finally:
            vite.stdin.close()
            try:
                vite.wait(timeout=5)
            except subprocess.TimeoutExpired:
                vite.terminate()


if __name__ == "__main__":
    sys.exit(main())

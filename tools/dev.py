"""Start the development UI and one Electron-owned local service."""
import os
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


def environments(source, flags):
    # The build, Vite, and the executable lookup must not inherit provider settings.
    ui = {key: value for key, value in source.items()
          if not key.upper().startswith("GHOST_") and key.upper() not in ("OPENAI_API_KEY", "ELECTRON_RUN_AS_NODE")}
    ui["GHOST_DEV"] = "1"
    desktop = ui.copy()
    if "--smoke" in flags:
        desktop["GHOST_SMOKE"] = "1"
    elif "--workspace" not in flags and source.get("GHOST_ENABLE_REMOTE") == "1":
        for key in ("GHOST_ENABLE_REMOTE", "GHOST_LLM_BASE_URL", "GHOST_LLM_MODEL",
                    "GHOST_LLM_API_KEY", "OPENAI_API_KEY"):
            if key in source:
                desktop[key] = source[key]
    return ui, desktop


def main():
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
            flags = ["--workspace"] if "--workspace" in sys.argv else []
            with subprocess.Popen([exe, ".", *flags], cwd=ROOT / "desktop", env=desktop,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as electron:
                try:
                    passed = False
                    for line in electron.stdout:
                        if "--smoke" in sys.argv:
                            message = line.decode("utf-8", errors="replace").strip()
                            if message.startswith(("stage:", "FAIL Electron", "PASS Electron")):
                                print(message, flush=True)
                            if message == "PASS Electron + FastAPI + local engine":
                                passed = True
                    status = electron.wait()
                    print(f"Electron exit: {status}", flush=True)
                    return status or int("--smoke" in sys.argv and not passed)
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

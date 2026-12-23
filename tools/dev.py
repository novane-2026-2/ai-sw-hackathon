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


def run(*args):
    print("+", *map(str, args), flush=True)
    subprocess.run(args, cwd=ROOT, check=True)


def main():
    if not PYTHON.exists():
        sys.exit("Set up .venv first (see README.md).")
    run(NPM, "--prefix", "desktop", "run", "build")
    env = {key: value for key, value in os.environ.items() if not key.startswith("GHOST_")}
    env["GHOST_DEV"] = "1"
    env.pop("ELECTRON_RUN_AS_NODE", None)
    if not (ROOT / "desktop/node_modules/electron").is_dir():
        sys.exit("Run npm --prefix desktop ci first.")
    if "--smoke" in sys.argv:
        env["GHOST_SMOKE"] = "1"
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
            with subprocess.Popen([exe, ".", *flags], cwd=ROOT / "desktop", env=env,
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

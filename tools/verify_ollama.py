"""Opt-in, single-draft check of a local Ollama installation via GHOST's private API.

Run from the project root with the project's Python. The operator must set
GHOST_LLM_BASE_URL and GHOST_LLM_MODEL explicitly, then pass --live.
"""
import argparse
import asyncio
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
LOCAL = {"http://127.0.0.1:11434/v1", "http://localhost:11434/v1", "http://[::1]:11434/v1"}


def environment(source, data_dir):
    """Allowlist only process essentials. No provider keys, proxies or user data directories."""
    base = source.get("GHOST_LLM_BASE_URL", "").strip().removesuffix("/")
    model = source.get("GHOST_LLM_MODEL", "").strip()
    if (base not in LOCAL or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,179}", model)
            or model.lower().endswith((":cloud", "-cloud"))):
        return None
    allowed = {"SYSTEMROOT", "WINDIR", "PATH", "PATHEXT", "TEMP", "TMP", "COMSPEC", "LANG"}
    return {name: value for name, value in source.items() if name.upper() in allowed} | {
        "GHOST_API_TOKEN": secrets.token_hex(32), "GHOST_DATA_DIR": str(data_dir),
        "GHOST_ENGINE": "real", "GHOST_ENABLE_REMOTE": "0",
        "GHOST_LLM_BASE_URL": base, "GHOST_LLM_MODEL": model,
        "PYTHONUTF8": "1", "PYTHONNOUSERSITE": "1",
    }


def _request(port, token, payload=None):
    client = HTTPConnection("127.0.0.1", port, timeout=50 if payload else 2)
    try:
        headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
        if payload:
            client.request("POST", "/v1/advise", json.dumps(payload).encode(), headers)
        else:
            client.request("GET", "/v1/health", headers=headers)
        with client.getresponse() as response:
            if response.status != 200:
                raise ValueError("unexpected status")
            body = json.loads(response.read(256 * 1024))
            if not isinstance(body, dict):
                raise ValueError("invalid response")
            return body, response.getheader("X-Ghost-Advisor")
    finally:
        client.close()


async def _probe(process, token):
    line = await asyncio.wait_for(process.stdout.readline(), timeout=15)
    if not re.fullmatch(rb"[0-9]{1,5}", line.strip()) or not 1 <= int(line) <= 65535:
        return "startup_failed"
    port = int(line)
    deadline = time.monotonic() + 15
    while process.returncode is None and time.monotonic() < deadline:
        try:
            health, label = await asyncio.to_thread(_request, port, token)
        except ConnectionRefusedError:
            await asyncio.sleep(.15)
            continue
        if health.get("ok") is not True or health.get("version") != "1.0.0" or label != "ollama":
            return "not_ollama"
        break
    else:
        return "startup_failed"

    draft = {
        "requestId": uuid4().hex, "draftId": uuid4().hex, "revision": 1,
        "text": "동아리 발표용 행사 소개 자료를 정리해줘.", "platform": "other", "source": "manual",
        "context": "", "mode": "review", "remoteAllowed": True, "choiceId": None, "level": 1,
    }
    # Retry startup readiness only. Never re-send the model request.
    result, _ = await asyncio.to_thread(_request, port, token, draft)
    usage = result.get("usage")
    if (any(result.get(k) != draft[k] for k in ("requestId", "draftId", "revision"))
            or result.get("status") not in ("pass", "suggest", "clarify", "tip")
            or not isinstance(usage, dict) or usage.get("engine") != "local" or not usage.get("model")):
        return "invalid_response"
    return "ollama" if usage["model"] == "ollama" else "fallback"


async def _run():
    with tempfile.TemporaryDirectory(prefix="ghost-ollama-") as folder:
        env = environment(os.environ, folder)
        if env is None:
            return "configure_local_url_and_model"
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-B", "-m", "tools.service", cwd=ROOT, env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        try:
            state = await _probe(process, env["GHOST_API_TOKEN"])
        finally:
            process.stdin.close()
            try:
                await asyncio.wait_for(process.wait(), timeout=5)
            except TimeoutError:
                process.kill()
                await process.wait()
        return state if process.returncode == 0 else "service_failed"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--live", action="store_true", required=True,
                        help="Allow one synthetic review via a local Ollama model.")
    parser.parse_args(argv)
    try:
        state = asyncio.run(_run())
    except (OSError, HTTPException, ValueError, RecursionError, OverflowError):
        state = "verification_failed"
    print(json.dumps({"state": state}))
    return 0 if state == "ollama" else 1


if __name__ == "__main__":
    raise SystemExit(main())

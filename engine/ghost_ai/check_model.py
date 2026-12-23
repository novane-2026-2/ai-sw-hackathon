"""Opt-in remote smoke check. No keys, model output or prompts in console logs."""
import argparse
import asyncio
from functools import partial
import json
import os
from pathlib import Path

from . import provider
from .demo import sample
from .engine import _analyze


def configured():
    if provider.configuration():
        return True
    path = Path(__file__).resolve().parents[1] / ".env.local"
    if path.is_file() and not path.is_symlink():
        # Only this CLI reads project-local secrets. Never source an env script.
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "OPENAI_API_KEY" and value.strip():
                os.environ["OPENAI_API_KEY"] = value.strip().strip("'\"")
                break
    return bool(provider.configuration())


async def check(*, strict=False):
    req = sample("초보자에게 설명할 때 예시를 어떻게 지정하면 좋아?", "ask")
    complete = partial(provider.complete, strict=True) if strict else provider.complete
    result = await _analyze(dict(req, remoteAllowed=True), complete)
    usage = result["usage"]
    return {"validated": usage["engine"] == "remote" and result["status"] == "tip",
            "basis": usage["basis"], "latencyMs": usage["latencyMs"],
            "inputTokens": usage["inputTokens"], "outputTokens": usage["outputTokens"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="send one synthetic, potentially billable request")
    if not parser.parse_args().live:
        parser.error("Use --live to authorize a synthetic request")
    if not configured():
        raise SystemExit("No configured model. No request sent.")
    summary = asyncio.run(check())
    print(json.dumps(summary))
    if not summary["validated"]:
        raise SystemExit("Provider response not verified. No automatic retry.")


if __name__ == "__main__":
    main()

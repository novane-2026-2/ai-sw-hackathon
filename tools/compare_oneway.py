"""Compare first-review paths on synthetic drafts. Never reads user prompts.

python -B -m tools.compare_oneway                 # no model calls
python -B -m tools.compare_oneway --live          # 10 fixed prompts, up to 30 local calls
python -B -m tools.compare_oneway --live --limit 1000  # up to 3000 local calls

The same unmodified draft reaches each arm. A clarification ends the first
review. Costs cover coaching only. Timings include each path's own validation,
timeout and fallback behavior, so this does not isolate model quality.
"""
import argparse
import asyncio
from collections import Counter
from http.client import HTTPException
from itertools import islice
import json
from math import ceil
import secrets
from time import monotonic, perf_counter

from engine.ghost_ai import engine, oneway, validation
from engine.ghost_ai.demo import sample
from engine.ghost_ai.oneway_eval import CANONICAL, cases
from server.ghost_api import prompt_advisor as advisor
from server.ghost_api.config import Config
from server.ghost_api.local_coach import LocalCoach
from server.ghost_api.models import Analysis, AnalyzeRequest, MAX_SAFE_INTEGER


_ARMS = ("local", "plain", "advise", "oneway")


async def _plain(target, draft):
    # Same response contract as /advise, no retrieval and no local suggestions.
    counts = None
    try:
        async with asyncio.timeout(advisor._BUDGET_SECONDS):
            response = await advisor._complete(target, draft["text"], advisor._BUDGET_SECONDS, bare=True)
        if response:
            raw, _, counts = response
            if counts and sum(counts) > MAX_SAFE_INTEGER:
                counts = None
            item = engine._candidate(raw, draft)
            if item:
                result = item.response(draft, perf_counter(), "ollama", counts)
                if not validation.problem(draft, result):
                    return Analysis.model_validate(result).status, counts
    except (OSError, HTTPException, ValueError, OverflowError, RecursionError):
        pass
    return "unavailable", counts


async def _review(arm, text, coach):
    draft = dict(sample(text), source="accessibility")
    started = monotonic()
    if arm == "plain":
        status, counts = await _plain(coach.target, draft)
        return status, True, status != "unavailable", counts

    local = await engine.analyze(draft)
    if arm == "local":
        return local["status"], False, False, None
    model = Analysis.model_validate(local)
    if arm == "advise":
        request = AnalyzeRequest.model_validate(dict(draft, remoteAllowed=True))
        result = await advisor.advise(coach.target, request, model, started, session_token=coach.config.token)
        routed = True  # requested path, may stop before transport due to guards
        expected = "ollama"
    else:
        request = AnalyzeRequest.model_validate(draft)
        result = await coach.review(request, model, started, None)
        routed = oneway.plan(draft, local) is not None
        expected = oneway.VERSION
    out = Analysis.model_validate(result)
    usage = out.usage
    counts = (usage.inputTokens, usage.outputTokens) if usage.basis == "measured" else None
    return out.status, routed, usage.model == expected, counts


class _Arm:
    def __init__(self):
        self.status = Counter()
        self.elapsed = []
        self.routed = self.accepted = self.measured = self.input = self.output = 0

    def record(self, elapsed, status, routed, accepted, counts):
        self.elapsed.append(elapsed)
        self.status[status] += 1
        self.routed += int(routed)
        self.accepted += int(accepted)
        if counts:
            self.measured += 1
            self.input += counts[0]
            self.output += counts[1]

    def summary(self):
        ordered = sorted(self.elapsed)
        complete = self.measured > 0 and self.measured == self.routed
        return {
            "cases": len(ordered), "status": dict(self.status),
            "modelRoutes": self.routed, "modelResultsUsed": self.accepted,
            "fallbackOrUnavailable": self.routed - self.accepted,
            "usageReports": self.measured,
            "inputTokens": self.input if complete else None,
            "outputTokens": self.output if complete else None,
            "elapsedMs": round(sum(ordered), 2),
            "p95Ms": round(ordered[ceil(.95 * len(ordered)) - 1], 2),
        }


async def compare(*, live=False, limit=None):
    if limit is not None and (type(limit) is not int or not 1 <= limit <= 1000):
        raise ValueError("limit must be between 1 and 1000")
    texts = CANONICAL if limit is None else tuple(c["text"] for c in islice(cases(), limit))
    report = {
        "suite": "canonical" if limit is None else "synthetic-matrix", "cases": len(texts),
        "quality": None, "scope": "first review only, coaching tokens only",
    }
    if not live:
        eligible = 0
        for text in texts:
            req = dict(sample(text), source="accessibility")
            eligible += int(oneway.plan(req, await engine.analyze(req)) is not None)
        return dict(report, state="dry_run", modelCalls=0, plannedOnewayRoutes=eligible)

    config = Config(secrets.token_hex(32), 47831, "real", None, enable_remote=False)
    target = advisor.configured(config)
    if not (target and target.label == "ollama" and target.base in advisor._LOCAL
            and not target.key and "cloud" not in target.model.casefold()):
        return dict(report, state="configure_local_url_and_model")
    coach = LocalCoach(target, config)
    arms = {arm: _Arm() for arm in _ARMS}
    for index, text in enumerate(texts):
        # Rotate order so no arm is always first on a cold task.
        offset = index % len(_ARMS)
        for arm in _ARMS[offset:] + _ARMS[:offset]:
            start = monotonic()
            row = await _review(arm, text, coach)
            arms[arm].record((monotonic() - start) * 1000, *row)
    state = "completed" if any(a.accepted for a in arms.values()) else "no_valid_model_output"
    return dict(report, state=state, arms={k: a.summary() for k, a in arms.items()},
                notes="Routes include guarded requests and are not transport calls. "
                      "Fallback includes timeouts, guard skips, rejected responses and retained local advice. "
                      "Totals are null without usage for every routed request.")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--live", action="store_true", help="Allow up to three local Ollama calls per case.")
    parser.add_argument("--limit", type=int, help="Use the first 1–1000 synthetic matrix cases instead.")
    args = parser.parse_args(argv)
    if args.limit is not None and not 1 <= args.limit <= 1000:
        parser.error("--limit must be between 1 and 1000")
    try:
        report = asyncio.run(compare(live=args.live, limit=args.limit))
    except (OSError, HTTPException, ValueError, OverflowError, RecursionError):
        report = {"state": "comparison_failed"}
    print(json.dumps(report))
    return 0 if report["state"] in {"completed", "dry_run"} else 1


if __name__ == "__main__":
    raise SystemExit(main())

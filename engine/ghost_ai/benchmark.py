"""Compare identical synthetic tasks. No prompt, completion or user history in results."""
import argparse
import asyncio
from collections import Counter
from dataclasses import dataclass
import json
from math import ceil
from pathlib import Path
import re
from time import perf_counter
from unicodedata import normalize

from . import provider
from .check_model import configured
from .demo import sample
from .engine import _analyze
from .benchmark_checks import format_ok


@dataclass(frozen=True)
class Case:
    id: str
    draft: str
    choice: str | None
    required: tuple[str, ...]


def load_cases():
    cases = []
    data = Path(__file__).parent / "data"
    for filename in ("bench_tasks.tsv", "bench_writing.tsv"):
        for line in (data / filename).read_text(encoding="utf-8").splitlines():
            key, draft, option, a, b, c = line.split("\t")
            if not draft or not all((a, b, c)) or len({a, b, c}) != 3:
                raise ValueError("Incomplete benchmark task")
            cases.append(Case(key, draft, None if option == "-" else option, (a, b, c)))
    groups = Counter(re.sub(r"\d+$", "", c.id) for c in cases)
    if len(set(c.id for c in cases)) != 50 or groups != dict.fromkeys(
            ("ppt", "mail", "code", "report", "research"), 10):
        raise ValueError("Expected ten unique tasks in each of five domains")
    return cases


def _domain(case_id):
    return re.sub(r"\d+$", "", case_id)


def select_cases(limit):
    """Each successive block of five contains each task type exactly once."""
    if type(limit) is not int or not 1 <= limit <= 50:
        raise ValueError("Expected 1 to 50 cases")
    groups = {}
    for case in load_cases():
        groups.setdefault(_domain(case.id), []).append(case)
    return [case for block in zip(*groups.values(), strict=True) for case in block][:limit]


async def preview(case, *, coach=None):
    """Synthetic users take the suggested edit and select a predefined clarification."""
    request = sample(case.draft)
    request["remoteAllowed"] = coach is not None
    result = await _analyze(request, coach)
    if result["status"] == "clarify":
        if case.choice not in {opt["id"] for opt in result["choices"]}:
            raise ValueError("Missing benchmark choice for " + case.id)
        request.update(choiceId=case.choice, requestId=case.id + "-choice")
        result = await _analyze(request, coach)
    elif case.choice:
        raise ValueError("Stale benchmark choice for " + case.id)
    if result["status"] == "clarify":
        raise ValueError("Unresolved preview")
    return result["rewrite"] or case.draft, result["status"]


def _normalized(text):
    return re.sub(r"\s+", "", normalize("NFKC", text).casefold())


def _measured(counts):
    return (isinstance(counts, (tuple, list)) and len(counts) == 2
            and all(type(n) is int and n >= 0 for n in counts) and sum(counts) > 0)


async def _attempt(prompt, case, generate):
    criteria = case.required
    messages = [
        {"role": "system", "content": "주어진 정보만으로 사용자의 과제를 수행해. 원문의 고유명사와 수치는 정확히 유지해."},
        {"role": "user", "content": prompt},
    ]
    start = perf_counter()
    total_in = total_out = hits = 0
    error = None
    known = True
    valid = False
    for turn in range(2):
        try:
            result = await generate([dict(m) for m in messages])
        except (OSError, ValueError, TimeoutError, provider.HTTPException):
            result = None
        if result is None:
            known = False
            error = "transport"
            break
        text, counts = result
        if not _measured(counts):
            known = False
        else:
            total_in += counts[0]
            total_out += counts[1]
        if not isinstance(text, str) or not text.strip():
            error = "empty_or_incomplete"
            break
        answer = _normalized(text)
        missing = [v for v in criteria if _normalized(v) not in answer]
        hits = len(criteria) - len(missing)
        valid = (_normalized(case.draft) not in answer and _normalized(prompt) not in answer
                 and format_ok(case.id, text))
        if (not missing and valid) or turn:
            break
        feedback = "요청을 반복하지 말고 지시한 형식에 맞는 결과물을 작성해줘."
        if missing:
            feedback += " 다음 누락 항목을 반영해줘. " + ", ".join(missing)
        messages.extend((
            {"role": "assistant", "content": text},
            {"role": "user", "content": feedback},
        ))
    return {
        "passed": valid and hits == len(criteria) and error is None,
        "formatAndEchoCheck": valid,
        "matched": hits, "followups": turn, "error": error,
        "inputTokens": total_in if known else None, "outputTokens": total_out if known else None,
        "latencyMs": round((perf_counter() - start) * 1000, 2),
    }


async def run(cases, generate=None, *, coach=None, on_pair=None):
    """Measure a coach call even if its answer is discarded by the engine."""
    if coach is not None and generate is None:
        raise ValueError("Remote coaching requires a paired experiment")
    results = []
    for index, case in enumerate(cases):
        start = perf_counter()
        coach_counts = []

        async def tracked(*args):
            result = await coach(*args)
            coach_counts.append(result[2] if result else None)
            return result

        improved, status = await preview(case, coach=tracked if coach else None)
        known = all(_measured(pair) for pair in coach_counts)
        overhead_in = sum(pair[0] for pair in coach_counts) if known else None
        overhead_out = sum(pair[1] for pair in coach_counts) if known else None
        elapsed = round((perf_counter() - start) * 1000, 2)
        row = {"id": case.id, "status": status, "coachMs": elapsed,
               "beforeChars": len(case.draft), "afterChars": len(improved),
               "changed": improved != case.draft, "coachApiCalls": len(coach_counts),
               "coachInput": overhead_in, "coachOutput": overhead_out,
               "baseline": None, "ghost": None}
        results.append(row)
        if not generate:
            continue
        # Alternate call order. Keep each conversation isolated.
        arms = [("baseline", case.draft), ("ghost", improved)]
        for side, prompt in (arms if index % 2 == 0 else reversed(arms)):
            result = await _attempt(prompt, case, generate)
            row[side] = result
            if side == "ghost":
                result["latencyMs"] = round(result["latencyMs"] + elapsed, 2)
                if known and result["inputTokens"] is not None:
                    result["inputTokens"] += overhead_in
                    result["outputTokens"] += overhead_out
                else:
                    result["inputTokens"] = result["outputTokens"] = None
        if on_pair is not None:
            on_pair(row)
    return summarize(results, paired=generate is not None)


def _timing(samples):
    if not samples:
        return None
    return {"mean": round(sum(samples) / len(samples), 2),
            "p95": sorted(samples)[ceil(.95 * len(samples)) - 1]}


def _arm(runs):
    measured = [r for r in runs if r["inputTokens"] is not None]
    first = sum(r["passed"] and not r["followups"] for r in runs)
    retries = sum(r["followups"] for r in runs)
    delays = [r["latencyMs"] for r in runs]
    return {
        "passed": sum(r["passed"] for r in runs),
        "firstPass": first,
        "firstPassPercent": round(100 * first / len(runs), 2) if runs else None,
        "followups": retries, "generationCalls": len(runs) + retries,
        "errors": sum(bool(r["error"]) for r in runs),
        "measuredRuns": len(measured),
        "measuredInput": sum(r["inputTokens"] for r in measured) if measured else None,
        "measuredOutput": sum(r["outputTokens"] for r in measured) if measured else None,
        "latencyMs": round(sum(delays), 2), "latencyStatsMs": _timing(delays),
    }


def _summary(results, paired):
    """Also used for checkpoints after complete pairs, without any draft or answer."""
    comparable = saved = base_total = ghost_total = controls = control_delta = 0
    for row in results if paired else ():
        a, b = row["baseline"], row["ghost"]
        if all(r["passed"] and r["inputTokens"] is not None for r in (a, b)):
            if not row["changed"] and not row["coachApiCalls"]:
                controls += 1
                control_delta += a["inputTokens"] + a["outputTokens"] - b["inputTokens"] - b["outputTokens"]
                continue
            comparable += 1
            base_total += a["inputTokens"] + a["outputTokens"]
            ghost_total += b["inputTokens"] + b["outputTokens"]
            saved = base_total - ghost_total
    summary = {
        "mode": "paired" if paired else "offline", "cases": len(results),
        "rewritten": sum(r["status"] == "suggest" for r in results),
        "shortened": sum(r["beforeChars"] > r["afterChars"] for r in results),
        "comparable": comparable, "coachApiCalls": sum(r["coachApiCalls"] for r in results),
        "controlPairs": controls, "controlDeltaTokens": control_delta if controls else None,
        "qualityCheck": "required-terms+format+no-echo",
        "savedTokens": saved if comparable else None,
        "savedPercent": round(100 * saved / base_total, 2) if base_total else None,
        "pairedBaselineTokens": base_total if comparable else None,
        "pairedGhostTokens": ghost_total if comparable else None,
        "results": results,
    }
    summary["coachLatencyMs"] = _timing([r["coachMs"] for r in results])
    summary["inputCharsBefore"] = sum(r["beforeChars"] for r in results)
    summary["inputCharsAfter"] = sum(r["afterChars"] for r in results)
    summary["coachTokens"] = (sum(r["coachInput"] + r["coachOutput"] for r in results)
                              if all(r["coachInput"] is not None for r in results) else None)
    if paired:
        for side in ("baseline", "ghost"):
            summary[side] = _arm([row[side] for row in results])
        summary["followupsAvoided"] = summary["baseline"]["followups"] - summary["ghost"]["followups"]
        # Show total usage even for unsuccessful arms. Never treat missing usage as zero.
        measured_all = results and all(summary[s]["measuredRuns"] == len(results)
                                       for s in ("baseline", "ghost"))
        for side in ("baseline", "ghost"):
            data = summary[side]
            data["allTokens"] = data["measuredInput"] + data["measuredOutput"] if measured_all else None
    return summary


def summarize(results, *, paired):
    """Stable rollup for full runs and partial checkpoints. No drafts or completions."""
    summary = _summary(results, paired)
    groups = {}
    for row in results:
        groups.setdefault(_domain(row["id"]), []).append(row)
    summary["byDomain"] = {}
    for domain, rows in groups.items():
        data = _summary(rows, paired)
        data.pop("results")
        summary["byDomain"][domain] = data
    return summary


async def generate_live(base, model, key, messages):
    body = provider.completion_body(base, model, messages, 700)
    async with asyncio.timeout(8):
        data = await asyncio.to_thread(provider.exchange, base, key, body)
    if not data:
        raise ValueError("Missing response")
    reply = json.loads(data)
    usage = reply.get("usage") or {}
    counts = (usage.get("prompt_tokens"), usage.get("completion_tokens"))
    first = reply["choices"][0]
    text = first["message"].get("content") if first.get("finish_reason") == "stop" else None
    return text, counts


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="send up to four billable requests per synthetic case")
    parser.add_argument("--remote-coach", action="store_true", help="also allow one billable review per case")
    parser.add_argument("--limit", type=int, choices=range(1, 51), default=50)
    parser.add_argument("--details", action="store_true", help="show per-case metrics without content")
    args = parser.parse_args()
    generate = None
    if args.remote_coach and not args.live:
        parser.error("--remote-coach requires --live")
    if args.live:
        if not configured():
            raise SystemExit("No configured model. No request sent.")
        base, model, key = provider.configuration()

        async def generate(messages):
            try:
                return await generate_live(base, model, key, messages)
            except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError,
                    OverflowError, RecursionError, provider.HTTPException):
                raise SystemExit("Request failed. Stopped to avoid more calls.") from None

    report = await run(select_cases(args.limit), generate,
                       coach=provider.complete if args.remote_coach else None)
    if not args.details:
        report.pop("results")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    asyncio.run(main())

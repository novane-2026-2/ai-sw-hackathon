"""Opt-in OpenAI smoke check and paired experiment. Only aggregate metrics reach disk."""
import argparse
import asyncio
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

from . import benchmark, check_model, provider


class Stopped(RuntimeError):
    """A fixed diagnostic code, never raw model or exception text."""


async def _request(awaitable):
    try:
        return await awaitable
    except provider.ResponseError as exc:
        raise Stopped(exc.code) from None
    except PermissionError:
        raise Stopped("connection_denied") from None
    except TimeoutError:
        raise Stopped("timeout") from None
    except (OSError, provider.HTTPException):
        raise Stopped("transport") from None
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, RecursionError):
        raise Stopped("invalid_response") from None


def _write(target, report):
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", dir=target.parent, encoding="utf-8", delete=False) as f:
        json.dump(report, f, indent=2)
    Path(f.name).replace(target)


async def run_verification(target: Path, *, limit=50, remote_coach=False):
    if type(limit) is not int or not 1 <= limit <= 50:
        raise ValueError("Expected 1 to 50 cases")
    cases = benchmark.load_cases()[:limit]
    rows = []
    report = {"state": "running", "check": None, "completed": 0, "requested": limit,
              "remoteCoach": remote_coach, "error": None, "summary": None}
    _write(target, report)

    def checkpoint(row):
        rows.append(row)
        summary = benchmark.summarize(rows, paired=True)
        summary.pop("results")
        report.update(completed=len(rows), summary=summary)
        _write(target, report)

    try:
        if not check_model.configured():
            raise Stopped("not_configured")
        base, model, key = provider.configuration()
        if base != provider.OPENAI_BASE:
            raise Stopped("expected_openai_endpoint")
        check = await _request(check_model.check(strict=True))
        report["check"] = check
        if not check["validated"]:
            raise Stopped("coach_not_verified")
        if check["basis"] != "measured":
            raise Stopped("missing_usage")

        async def generate(messages):
            result = await _request(benchmark.generate_live(base, model, key, messages))
            if not benchmark._measured(result[1]):
                raise Stopped("missing_usage")
            return result

        async def coach(*args):
            result = await _request(provider.complete(*args, strict=True))
            if not result or not benchmark._measured(result[2]):
                raise Stopped("missing_coach_usage")
            return result

        await benchmark.run(cases, generate, coach=coach if remote_coach else None, on_pair=checkpoint)
        report["state"] = "complete"
    except Stopped as exc:
        report.update(state="failed", error=str(exc))
    _write(target, report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True,
                        help="authorize one smoke request and up to four billable generations per task")
    parser.add_argument("--remote-coach", action="store_true",
                        help="allow up to one additional billable review per task")
    parser.add_argument("--limit", type=int, choices=range(1, 51), default=1)
    args = parser.parse_args()
    target = Path(__file__).resolve().parents[1] / ".local" / "verification.json"
    if target.parent.is_symlink() or target.parent.is_junction() or target.is_symlink():
        raise SystemExit("Unsafe output path")
    print(f"Up to {1 + args.limit * (4 + int(args.remote_coach))} billable calls. "
          "Metrics only in engine/.local/verification.json", flush=True)
    result = asyncio.run(run_verification(target, limit=args.limit, remote_coach=args.remote_coach))
    print(json.dumps(result, indent=2))
    if result["state"] != "complete":
        raise SystemExit(1)


if __name__ == "__main__":
    main()

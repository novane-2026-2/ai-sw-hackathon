"""Run from repository root with python -m engine.rubric_eval.compare."""
import asyncio
from collections import Counter
from math import ceil
from pathlib import Path
from statistics import median
from time import perf_counter_ns

from ..ghost_ai.demo import sample
from ..ghost_ai.engine import analyze
from .candidate import candidate

# Translate existing choice IDs to the same semantics, not just a broad skill.
EXISTING = {"slides": "slides", "mail_meet": "mail", "mail_basis": "appeal",
            "mail_prof": "reader", "code_fix": "change", "summary_points": "format",
            "ppt_new": "audience", "trip_route": "trip_priority",
            "edit_style": "edit_direction", "pitch_short": "duration"}
DATA = Path(__file__).with_name("heldout.tsv")
COLUMNS = ("맞음", "엉뚱함", "놓침", "참견", "무개입")


def classify(expected, status, asked):
    if expected == "-":
        return "무개입" if status == "pass" else "참견"
    if status != "clarify":
        return "놓침"
    return "맞음" if expected == asked else "엉뚱함"


async def main():
    rows = [line.split("\t") for line in DATA.read_text(encoding="utf-8").splitlines()]
    assert len({text for _, _, text in rows}) == len(rows) == 60
    topics = list(dict.fromkeys(topic for topic, _, _ in rows))
    assert len(topics) == 6
    for topic in topics:
        subset = [expected for name, expected, _ in rows if name == topic]
        assert len(subset) == 10 and subset.count("-") == 5
    results = {}
    timings = [[], []]
    for repeat in range(5):  # full warm-up then four measured rounds
        for i in (range(60) if repeat in (0, 1, 2) else reversed(range(60))):
            topic, expected, text = rows[i]
            request = sample(text, "auto")
            assert not request["remoteAllowed"]
            for version in ((0, 1) if (i + repeat) % 2 else (1, 0)):
                run = (analyze, candidate)[version]
                start = perf_counter_ns()
                out = await run(request)
                duration = (perf_counter_ns() - start) / 1e6
                if repeat:
                    timings[version].append(duration)
                if version:
                    status, asked, question = out.status, out.intent, out.question
                    assert all(s in ("있음", "부족", "필요 없음") for s in out.states.values())
                    if status == "clarify":
                        assert 2 <= len(out.choices) <= 4 and question.count("?") == 1 and out.reason
                    if status == "pass":
                        assert out.pass_reason in ("wellSpecified", "noCoachingNeeded")
                else:
                    status, question = out["status"], out["question"]
                    asked = ""
                    if status == "clarify":
                        key = out["choices"][0]["id"]
                        asked = EXISTING.get(key, key)
                result = (classify(expected, status, asked), asked or status, question or "")
                assert results.setdefault((i, version), result) == result
    print("주제 | 버전 |", " | ".join(COLUMNS))
    for label in topics + ["합계"]:
        for version in (0, 1):
            c = Counter(results[i, version][0] for i, (topic, _, _) in enumerate(rows)
                        if topic == label or label == "합계")
            print(label, version, *(c[k] for k in COLUMNS))
    for version, times in enumerate(timings):
        print("ms", version, len(times), round(median(times), 3),
              round(sorted(times)[ceil(.95 * len(times)) - 1], 3))
    for i, (_, expected, _) in enumerate(rows):
        print(i+1, expected, results[i, 0][1], results[i, 1][1])


if __name__ == "__main__":
    asyncio.run(main())

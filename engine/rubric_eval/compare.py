"""Development replay only. No held-out answers are inferred or scored."""
import asyncio
from pathlib import Path

from ..ghost_ai.demo import sample
from .candidate import AXES, candidate

DATA = Path(__file__).with_name("heldout.tsv")  # Historical filename from 238afa7.


async def main():
    for number, row in enumerate(DATA.read_text(encoding="utf-8").splitlines(), 1):
        topic, _, text = row.split("\t")
        req = sample(text, "auto")
        out = await candidate(req)
        print(number, topic, out.action or "미분류", out.question or out.pass_reason or out.status)
        if out.status == "pass":
            assert out.pass_reason in ("undetermined", "wellSpecified", "noCoachingNeeded")
        if out.status != "clarify":
            continue
        assert set(out.states) == set(AXES)
        assert len(out.choices) == len(set(out.choice_ids)) and 2 <= len(out.choices) <= 4
        assert out.question.count("?") == 1 and out.reason and "\n" not in out.reason
        for choice in out.choice_ids:
            result = await candidate(dict(req, mode="review", choiceId=choice))
            assert result.status in ("suggest", "tip"), (number, choice)
            if result.status == "suggest":
                assert result.rewrite and result.rewrite != text
            else:
                assert result.reason and result.rewrite is None


if __name__ == "__main__":
    asyncio.run(main())

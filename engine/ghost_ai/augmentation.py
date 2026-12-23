"""Deterministic synthetic Korean drafts. Keep each seed family in just one fold."""
from dataclasses import dataclass
from pathlib import Path
import re


@dataclass(frozen=True)
class Example:
    slug: str
    family: int
    text: str
    addition: str
    reason: str


def _variations(draft, family):
    base = draft.removesuffix("줘").rstrip()
    if base.endswith("고 싶어"):
        base = base.removesuffix("고 싶어") + "도록 도와"
    head, sep, tail = base.rpartition(" ")
    compact = base.replace(" ", "")
    # Vary register, keyboard spelling and spacing. Never shuffle technical names.
    yield draft
    yield f"{base} 주세요"
    yield f"{base}줄래?"
    yield f"혹시 {base} 줄 수 있어?"
    yield f"{compact}줘" if compact != base else f"부탁인데 {base}줘"
    if family < 2:
        return
    yield f"{base}주셈"
    yield f"{head}{sep}좀 {tail}줘"
    yield f"{base}죠"  # colloquial typo
    yield f"{base}주라"
    yield f"{base}줘 ㄱㄱ"


def samples(lessons, held_out=None):
    """2 main seeds x 5 forms, 4 narrower tasks x 10 forms. Exclude by seed."""
    for item in lessons:
        for j, (draft, addition, reason) in enumerate(item.options()):
            if held_out == j:
                continue
            for text in _variations(draft, j):
                yield Example(item.slug, j, text, addition, reason)


def validate(lessons):
    seen = {}
    for ex in samples(lessons):
        key = re.sub(r"\s+", " ", ex.text).strip().casefold()
        if key in seen:
            raise ValueError(f"Duplicate draft in {seen[key]} and {ex.slug}: family {ex.family}")
        seen[key] = ex.slug
    if len(seen) != 50 * len(lessons):
        raise ValueError("Incomplete training set")
    return len(seen)


def export(lessons):
    target = Path(__file__).resolve().parents[1] / ".local" / "training.tsv"
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("w", encoding="utf-8", newline="\n") as f:
        for e in samples(lessons):
            print(e.slug, e.family, e.text, e.addition, e.reason, sep="\t", file=f)
    return target

"""Optional caller-owned feedback counts. No identity, drafts, persistence or hidden state."""
from functools import lru_cache

from . import retrieval, skill_edits
from .engine import analyze
from .protocol import SKILLS

_EVENTS = frozenset({"independent", "missed", "accepted", "dismissed"})
_FIELDS = _EVENTS | {"progress", "recentMisses"}
_PRACTICE = {
    "goal": "먼저 이번에 바꿀 대상 하나를 짚어 봐.",
    "audience": "읽는 사람이 누구인지 한 단어로 적어 봐.",
    "format": "결과를 어디에 붙여 넣을지부터 떠올려 봐.",
    "constraints": "꼭 지킬 조건 하나를 먼저 정해 봐.",
    "preserve": "그대로 남겨야 할 부분도 적어 봐.",
    "concision": "같은 뜻으로 두 번 부탁한 부분을 찾아 봐.",
    "context": "참고 자료와 요청을 나눠 봐.",
    "model": "속도와 검토 깊이 중 우선할 것을 골라 봐.",
    "mcp": "읽기와 쓰기 중 필요한 권한부터 정해 봐.",
    "skills": "결과가 완성됐다고 판단할 기준을 직접 적어 봐.",
    "search": "근거를 확인할 출처와 기준일을 정해 봐.",
    "automation": "반복할 일과 직접 승인할 일을 구분해 봐.",
}


def empty_profile():
    return {}


@lru_cache(maxsize=1)
def _topics():
    mapping = {}
    model = skill_edits.load()
    if model:
        for lesson in model[0]:
            if lesson.enabled:
                for _, line, _ in lesson.options():
                    mapping.setdefault(line, set()).add("skills/" + lesson.slug)
    unique = {line: next(iter(keys)) for line, keys in mapping.items() if len(keys) == 1}
    return unique, frozenset(unique.values())


def feedback_keys(analysis):
    """Derive stable subtopics from local, unambiguous curated additions only."""
    skill = analysis["skill"]
    if skill == "none":
        return ()
    if (skill == "skills" and analysis["status"] == "suggest"
            and analysis["usage"]["engine"] == "local"
            and analysis["usage"]["model"] in (skill_edits.VERSION, retrieval.VERSION)):
        lines = analysis["rewrite"].rstrip().split("\n")[1:]
        mapping = _topics()[0]
        if lines and all(line in mapping for line in lines):
            return tuple(dict.fromkeys(mapping[line] for line in lines))
    return (skill,)


def _valid_skill(skill):
    return type(skill) is str and skill != "none" and (
        skill in SKILLS or (skill.startswith("skills/") and skill in _topics()[1]))


def _snapshot(profile):
    if type(profile) is not dict or len(profile) > len(_PRACTICE) + len(_topics()[1]):
        raise ValueError("Invalid profile")
    copy = {}
    for skill, row in profile.items():
        if (not _valid_skill(skill) or type(row) is not dict or row.keys() != _FIELDS
                or any(type(n) is not int or not 0 <= n <= 2**53 - 1 for n in row.values())
                or row["progress"] > min(8, row["independent"])
                or row["recentMisses"] > row["missed"]):
            raise ValueError("Invalid profile entry")
        copy[skill] = row.copy()
    return copy


def record(profile, skill, event):
    """The caller supplies one deduplicated outcome per task and event dimension."""
    if not _valid_skill(skill) or type(event) is not str or event not in _EVENTS:
        raise ValueError("Invalid feedback")
    updated = _snapshot(profile)
    row = updated.setdefault(skill, dict.fromkeys(sorted(_FIELDS), 0))
    if row[event] == 2**53 - 1:
        raise ValueError("Counter limit reached")
    row[event] += 1
    if event == "independent":
        row["progress"] = min(8, row["progress"] + 1)
        row["recentMisses"] = 0
    elif event == "missed":
        row["progress"] = max(0, row["progress"] - 2)
        row["recentMisses"] += 1
    return updated


def summary(profile):
    stats = _snapshot(profile)
    weak = []
    for skill, row in stats.items():
        decisions = row["accepted"] + row["dismissed"]
        row["acceptanceRate"] = row["accepted"] / decisions if decisions else None
        row["level"] = 1 + row["progress"] // 2
        if row["recentMisses"] >= 2:
            weak.append(skill)
    weak.sort(key=lambda skill: (-stats[skill]["recentMisses"], skill))
    return {"skills": stats, "weaknesses": weak}


def _protected(result):
    # Never suppress privacy, conflicting instructions or missing-context notices.
    return result["status"] == "tip" and result["skill"] in {"context", "constraints", "goal"}


def _history_keys(stats, result):
    """v1 clients may only retain aggregate 'skills' events. Prefer exact topics."""
    return tuple("skills" if (key.startswith("skills/") and key not in stats["skills"]
                              and "skills" in stats["skills"]) else key
                 for key in feedback_keys(result))


def _policy(stats, result, mode, level):
    if mode not in ("auto", "review", "ask") or type(level) is not int or not 1 <= level <= 5:
        raise ValueError("Invalid coaching mode or level")
    keys = _history_keys(stats, result)
    rows = [stats["skills"].get(key, {}) for key in keys]
    # A new task in a combined preview must not inherit another task's mastery.
    least_practiced = min((r.get("level", 1) for r in rows), default=1)
    effective = max(level, least_practiced)
    manual = mode != "auto"
    protected = _protected(result)
    important = result["status"] == "clarify" or any(k in stats["weaknesses"] for k in keys)
    # Frequent refusals reflect preference, not proficiency.
    quiet = all(r.get("dismissed", 0) >= 3 and r["acceptanceRate"] <= .25 for r in rows)
    automatic = effective < 5 and (important or (effective < 4 and not quiet))
    return {
        "show": result["status"] != "pass" and (manual or protected or automatic),
        "level": effective,
        "opacity": 1.0 if protected or manual else (1.0, .90, .75, .55, .35)[effective - 1],
    }


def display_policy(profile, analysis, mode, level=1):
    """Optional view advice, deliberately separate from the v1 Analysis response."""
    return _policy(summary(profile), analysis, mode, level)


async def analyze_personalized(request, profile):
    """Return v1 with a targeted tip. Do not rerun analysis or send the profile."""
    stats = summary(profile)
    request = request.copy() if type(request) is dict else request
    result = await analyze(request)
    if result["status"] == "pass" or _protected(result):
        return result
    skill = result["skill"]
    keys = _history_keys(stats, result)
    if request["mode"] == "ask" or result["status"] == "tip":
        return result
    if any(k in stats["weaknesses"] for k in keys):
        result["tip"] = _PRACTICE[skill] + " " + result["tip"]
    elif request["mode"] == "auto" and all(
            stats["skills"].get(k, {}).get("level", 1) >= 3 for k in keys):
        result["tip"] = _PRACTICE[skill]
    return result

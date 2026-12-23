"""Ephemeral, finite Korean edit constraints shared by rules and model checks."""
import re
from unicodedata import normalize


_TARGETS = {
    "source": r"출처|참고\s*문헌|인용\s*표기|원자료",
    "figures": r"수치|숫자|통계값",
    "order": r"순서|배열|(?<!재)정렬",
    "slide_count": r"(?:슬라이드|페이지|장표)\s*(?:개?수(?!정)|장수)|장수",
    "duration": r"발표\s*시간",
    "body": r"본문|글자\s*수|텍스트",
    "content": r"내용",
    "image": r"그림|이미지|사진",
    "table": r"(?<![가-힣])표(?!지|현|준|시|본)",
    "formula": r"수식|함수",
    "total": r"합계|총액",
}
# Match negated instructions before their verbs, e.g. "삭제하지 마" vs "삭제해".
_NEG = r"\s*지\s*(?:마|말|않|못)"
_ACTIONS = {
    "preserve": (
        rf"(?:삭제하|지우|없애|빼|빼버리|제외하|누락하|생략하|바꾸|수정하|변경하|줄이|건드리|건들|손대){_NEG}"
        r"|(?:삭제|제거|수정|변경|축소)\s*(?:금지|없이)|그대로|유지|보존|남겨|지켜"
    ),
    "remove": (
        rf"(?:넣|남기|쓰|포함하|추가하|표시하|사용하|기재하){_NEG}"
        r"|안\s*(?:넣|써|남겨)|삭제|지워|지우|없애|빼|생략|제거|제외|없이|금지"
    ),
    "change": r"바꿔|바꾸|변경|수정|교체|재배치|재정렬|섞어|줄여|줄이|축소|늘려|늘리|압축|짧게",
    "include": r"넣어|넣고|포함|추가|표시|기재|명시|첨부|삽입|작성|붙여|만들어|보여|제시|표기|적어|기록",
}
_TOKENS = re.compile("|".join(f"(?P<{k}>{v})" for k, v in {**_TARGETS, **_ACTIONS}.items()))
_JOIN = re.compile(r"\s*(?:와|과|이?랑|이나|나|및|하고|[·/,])\s*")
_LITERALS = re.compile(r'\x60{3}.*?(?:\x60{3}|\Z)|“[^”\n]*”|"[^"\n]*"|\x60[^\x60\n]*\x60', re.S)


def protected(fragment: str, locks: dict[str, str]) -> bool:
    match = _TOKENS.fullmatch(fragment)
    return bool(match and locks.get(match.lastgroup) == "preserve")


def incompatible(a: str, b: str) -> bool:
    if "conflict" in (a, b):
        return True
    return a != b and (a == "remove" or b == "remove" or {a, b} == {"preserve", "change"})


def extract(text: str) -> dict[str, str]:
    """Bind a verb to its nearest target(s) without crossing a sentence or a quote."""
    q = normalize("NFKC", _LITERALS.sub(".", text))
    found = {}
    targets = []
    end = 0
    for match in _TOKENS.finditer(q):
        kind = match.lastgroup
        gap = q[end:match.start()]
        end = match.end()
        if kind in _TARGETS:
            if not _JOIN.fullmatch(gap):
                targets.clear()
            targets.append(kind)
            continue
        # "본문에서 핵심 문구만 남겨" refers to a subset, not preserving all body text.
        if len(gap) <= 24 and not gap.startswith("에서") and not re.search(r"[\n.!?,;]", gap):
            for target in targets:
                previous = found.get(target)
                if previous and incompatible(previous, kind):
                    found[target] = "conflict"
                elif previous is None or previous == "include":
                    found[target] = kind
        targets.clear()
    return found


def conflicts(before: str, addition: str) -> bool:
    """Inspect only the added instructions; never take a model's word for preservation."""
    if not addition:
        return False
    old = extract(before)
    new = extract(addition)
    return ("conflict" in old.values() or "conflict" in new.values()
            or any(incompatible(old[k], new[k]) for k in old.keys() & new.keys()))

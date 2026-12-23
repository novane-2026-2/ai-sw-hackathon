"""Combine distinct, explicitly requested tasks into a single approval preview."""
import re
from unicodedata import normalize

from . import rules, skill_edits as edits
from .protocol import Advice

# Independent evidence for the deliverables prevents near-synonymous search
# results (PDF export vs PDF merging, multiple slide tools) from stacking.
_TASKS = {
    "deep-research": (r"사례|연구|리서치|자료\s*조사", r"조사|리서치|찾|분석", r"원자료|성과.{0,8}출처"),
    "competitor-profiling": (r"경쟁사|경쟁\s*서비스|벤치마킹", r"비교|분석|조사|벤치마킹", r"동일한?\s*기준|추정"),
    "xlsx": (r"엑셀|스프레드시트|excel", r"장부|지출|매출|가계부|예산|회비|정산", r"합계|수식|차트|그래프"),
    "pptx": (rules._PPT, r"만들|작성|제작|구성|바꿔|짜|정리|변환", r"장별|장마다|각\s*장|제목|대본|오타"),
    "social-media-skills": (r"쇼츠|릴스|숏폼", r"대본|기획|스크립트", r"도입부|후킹|첫\s*장면"),
    "copywriting": (r"홍보\s*문구|광고\s*문구|카피라이팅", r"작성|뽑아|쓰|써|만들", r"이점|고객의?\s*불편"),
    "notion-knowledge-capture": (r"노션|notion", r"회의|메모|위키", r"담당자|결정\s*사항"),
    "figma-implement-design": (r"피그마|figma", r"리액트|react|구현|퍼블리싱", r"컴포넌트"),
    "code-review": (r"코드\s*리뷰|코드\s*검토|pr\s*리뷰", r"리뷰|검토", r"위치|영향을"),
    "landing-page-design": (r"랜딩\s*페이지", r"만들|기획|작성|설계", r"참여.{0,6}이점|첫\s*화면"),
    "content-strategy": (r"콘텐츠|게시물", r"일정|캘린더", r"발행\s*순서"),
    "brainstorming": (r"아이디어|브레인스토밍", r"발상|구체화|브레인스토밍", r"누가|어떤\s*순간"),
}
_JOIN = re.compile(r"하고|해서|고\s|다음|\s뒤(?:에)?\s|이어서|후\s|또한|그리고|만들어\s*서|,|[+&]")
_AUDIENCE = frozenset(key for key, _, _ in rules.PRESENT.options)


def parts(text):
    q = normalize("NFKC", text).strip().casefold()
    if (len(q) > 240 or not _JOIN.search(q) or not edits._ACTION.search(q)
            or edits._SKIP.search(q) or rules._LITERAL.search(q) or re.search(r"['‘’“”]|차이|뭔지|예시로만", q)):
        return []
    anchors = {}
    for key, (noun, verb, covered) in _TASKS.items():
        match = re.search(noun, q)
        if match and re.search(verb, q) and not re.search(covered, q):
            anchors[key] = match.start()
    if len(anchors) < 2:
        return []
    model = edits.load()
    if not model:
        return []
    try:
        ranked, evidence = edits.predict(q, model)
    except (ValueError, KeyError, TypeError, OSError):
        return []
    matches = []
    for i, score in ranked:
        item = model[0][i]
        # Every component must pass the same scope and exclusions as a single
        # edit. A request for a cover page doesn't authorize slide body edits.
        if (item.slug in anchors and item.enabled and score >= .55
                and evidence.get(item.slug, 0) >= 5 and edits.supported(q, item, evidence)):
            matches.append(item)
            if len(matches) == 3:
                break
    return sorted(matches, key=lambda x: anchors[x.slug]) if len(matches) >= 2 else []


def propose(text, local, choice, level):
    clarifying = (local.status == "clarify" and local.question == rules.PRESENT.question)
    resolved = (local.status == "suggest" and choice in _AUDIENCE)
    if not (clarifying or resolved or local.status == "pass"):
        return None
    selected = parts(text)
    if not selected:
        return None
    labels = " + ".join(item.name for item in selected)
    if clarifying:
        return Advice("clarify", local.skill, f"{labels} · {local.tip}",
                      question=local.question, choices=local.choices)
    start = local.rewrite if resolved else text
    rewrite = "\n".join([start, *(item.addition for item in selected)])
    tip = " ".join(item.reason for item in selected) if level <= 2 else "각 작업의 완료 기준을 함께 적어 봐."
    return Advice("suggest", "skills", f"{labels} · {tip}", rewrite=rewrite)


def already_edited(text):
    if "\n" not in text or len(text) > 630:
        return False
    first, *rest = text.rstrip().split("\n")
    if len(rest) not in (2, 3):
        return False
    base, choice = first, None
    for key, _, note in rules.PRESENT.options:
        if first.endswith(" " + note):
            base, choice = first.removesuffix(" " + note), key
            break
    preview = propose(base, rules.inspect(base, "", choice, 1), choice, 1)
    return bool(preview and preview.rewrite == text.rstrip())

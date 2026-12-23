"""GHOST's offline skill lookup. Only the explicit sync command accesses the site."""
import argparse
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
import json
import math
from pathlib import Path
import re
from unicodedata import normalize

from .protocol import Advice

_DATA = Path(__file__).parent / "data"
_ORIGIN = "https://agenticskills.io/skills/"
_WORD = re.compile(r"[a-z0-9]+|[가-힣]+")
_PARTICLE = re.compile(r"(?:으로부터|에서도|에서는|으로|에서|부터|까지|처럼|하고|이랑|에게|만|은|는|이|가|을|를|로|에|의|와|과|도|랑|용|들)$")
_STOP = frozenset("""
a an the ai claude chatgpt codex cursor gemini agent agents skill skills tool tools
help using how use create and for to in on of my best with this from by or me build
스킬 도구 알려줘 있어 추천 검색 어떤 무엇 어떻게 어디 좋은 싶은 필요해 하는 이거 제발
찾아 찾아줘 추천해줘 만들어줘 해줘 작성 만들기 만들 제작 생성 사용 활용 기능 관련 거야
방법 자동으로 자동화 반복 매번 매주 매일 자주 계속 내가 작업 업무 하나 부탁 내가 같은
내용 정리 새로 자료 개선 정보 수정 설정 점검 필요한 포함 만들고 싶은데 보고 싶어
만드는 쓰는 어떤게 관련된 형식 여러 같이 도와줘 찾아봐 해야 직접 어떻게 적용
""".split())
_REQUEST = re.compile(
    r"스킬|(?<![a-z])skills?(?![a-z])|도구.{0,10}(?:추천|찾|있|알려|쓸)|"
    r"추천.{0,10}도구|어떤\s*도구|무슨\s*도구|자동화|매주|매일|매번|날마다|할\s*때마다|"
    r"반복(?:해서|적으로|\s*작업|\s*업무|하고\s*있)", re.I)
# These values refer to directory tags. Do not equate a browser chat with a coding agent.
_PLATFORM = {"claude": "claude-ai", "cursor": "cursor"}
_SHORTCUTS = {
    "pptx": ("ppt", "피피티", "파워포인트", "발표자료", "발표 슬라이드"),
    "xlsx": ("엑셀", "액셀", "스프레드시트", "excel", "시트 수식"),
    "docx": ("워드", "word 문서", "워드파일"),
    "pdf": ("피디에프", "pdf 합치", "pdf 병합", "스캔본", "pdf에서 표"),
    "frontend-design": ("홈페이지", "웹사이트 디자인", "웹 디자인", "웹페이지", "프론트엔드"),
    "social-media-skills": ("릴스", "인스타", "숏폼", "유튜브 쇼츠", "인스타그램"),
    "skill-creator": ("스킬 만들", "스킬로 만들", "스킬을 만들", "스킬 생성", "나만의 스킬"),
    "mcp-builder": ("mcp 서버", "mcp 만들", "mcp 연결", "mcp 개발", "mcp 연동"),
    "humanizer": ("ai 티", "ai가 쓴", "ai처럼", "기계적", "사람이 쓴", "자연스럽게"),
    "deep-research": ("리서치", "논문 조사", "자료 조사", "성공 사례", "해외 사례", "출처 조사"),
    "notion-knowledge-capture": ("노션", "노션에", "notion 회의록"),
    "systematic-debugging": ("디버깅", "버그 원인", "오류 해결", "오류 수정"),
    "imagegen": ("이미지 만들", "그림 그려", "사진 편집", "이미지 만들기"),
    "brainstorming": ("아이디어 구체화", "아이디어 발상", "브레인스토밍", "아이디어를 구체화"),
}


# A few non-adjacent phrases where a single noun is ambiguous ("PDF를 하나로 합쳐").
_INTENTS = {
    "pdf": (r"pdf|피디에프", r"합치|합쳐|병합|나누|쪼개|분리|스캔|추출"),
    "openai-pdf": (r"pdf|피디에프", r"잘림|잘리|깨지|깨짐|출력|레이아웃|여백"),
    "skill-creator": (r"스킬|skills?", r"직접.{0,6}만들|새로.{0,6}만들|나만의|스킬을\s*만들|스킬로\s*만들"),
    "code-review": (r"코드|\bpr\b|code", r"검토|리뷰|review"),
    "figma-implement-design": (r"피그마|figma", r"리액트|react|코드|구현|퍼블리싱"),
    "mcp-builder": (r"mcp", r"서버|구축|개발|연동|만들"),
    "humanizer": (r"ai|챗지피티|인공지능", r"말투|티\s*안|자연스럽|사람처럼"),
    "skill-seekers": (r"매뉴얼|사용 설명서|문서", r"스킬로|스킬\s*변환"),
    "social-media-skills": (r"인스타|릴스|쇼츠|숏폼", r"대본|후킹|캡션|스크립트"),
    "pptx": (r"ppt|발표\s*자료|피피티|파워포인트", r"슬라이드|장수|출처|줄이|줄여|본문|발표\s*시간"),
}


def _words(text):
    for token in _WORD.findall(normalize("NFKC", text).casefold()):
        if len(token) >= 3 and "가" <= token[0] <= "힣" and token not in _STOP:
            stem = _PARTICLE.sub("", token)
            if len(stem) >= 2:
                token = stem
        if len(token) >= 2 and token not in _STOP and not token.isdigit():
            yield token


def _compact(s):
    return "".join(_WORD.findall(normalize("NFKC", s).casefold()))


@dataclass(frozen=True)
class _Entry:
    row: dict
    title: str
    example: str
    aliases: tuple[str, ...]
    weights: dict[str, float]


@lru_cache(maxsize=1)
def _index():
    catalog = json.loads((_DATA / "agenticskills.json").read_text(encoding="utf-8"))
    topics = {}
    for line in (_DATA / "topics.tsv").read_text(encoding="utf-8").splitlines():
        slug, title, keywords, example = line.split("\t")
        if slug in topics or not title or not example or not keywords:
            raise ValueError("Incomplete or duplicate Korean topic")
        topics[slug] = (title, keywords.split("|"), example)
    entries, frequencies = [], Counter()
    for row in catalog["skills"]:
        slug = row["slug"]
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,119}", slug) or slug not in topics:
            raise ValueError("Missing or invalid topic ID")
        title, keywords, example = topics.pop(slug)
        aliases = dict.fromkeys([*keywords, *_SHORTCUTS.get(slug, ())])
        weights = {}
        for group, scale in (
            ([slug, row["name"]], 1.5), (aliases, 1.35), ([title], 1.1),
            (row["tags"], 0.85), ([row["author"], row["category"]], 0.45),
        ):
            for phrase in group:
                for token in _words(phrase):
                    weights[token] = max(scale, weights.get(token, 0))
        frequencies.update(weights.keys())
        entries.append(_Entry(row, title, example, tuple(map(_compact, aliases)), weights))
    if catalog["count"] != len(entries) or not entries or topics:
        raise ValueError("Skill index and Korean topic set differ")
    idf = {w: math.log(1 + len(entries) / df) for w, df in frequencies.items()}
    return entries, idf


def _score(q, joined, terms, entry, idf):
    row = entry.row
    if q == row["slug"] or q == row["name"].casefold():
        return 1000.0
    points = sum(entry.weights[t] * idf[t] for t in terms if t in entry.weights)
    # Prefer a complete phrase over several unrelated single words. Only match
    # Latin acronyms at word boundaries, so 'git' does not match 'digital'.
    bonus = 0
    for phrase in entry.aliases:
        if len(phrase) < 2 or phrase in _STOP:
            continue
        if phrase.isascii():
            matched = phrase in terms
        else:
            matched = phrase in joined
        if matched:
            bonus = max(bonus, 6.0 + min(12, len(phrase)))
    intent = _INTENTS.get(row["slug"])
    if intent and all(re.search(pattern, q) for pattern in intent):
        points += 16
    if (row["slug"] == "skill-creator"
            and re.search(r"매주|매일|반복|매번", q)
            and re.search(r"같은\s*(?:형식|양식|절차)|똑같이|템플릿|루틴", q)):
        points += 17
    if row["slug"] == "find-skills" and terms:
        bonus = 0
    return points + bonus


def notebook_kind(text: str) -> str | None:
    """'노트북' alone is not evidence of a programming environment."""
    q = normalize("NFKC", text).casefold()
    if not re.search(r"노트북|notebook|주피터|jupyter|ipynb|코랩|colab", q):
        return None
    if re.search(r"주피터|jupyter|ipynb|코랩|colab|(?<!엑)셀(?:을|로|에|이|마다|별|의|\s|$)|"
                 r"실행\s*순서|커널|실험\s*재현|실습\s*노트", q):
        return "jupyter"
    if re.search(r"추천|구매|구입|사려|살까|사고\s*싶|가격|가성비|예산|만원|사양|무게|배터리", q):
        return "computer"
    return None


def search_skills(query: str, *, limit: int = 3, platform: str | None = None) -> list[dict]:
    """Rank local skill metadata. 'platform' filters exact directory tags only."""
    if not isinstance(query, str) or len(query) > 16000:
        raise ValueError("Invalid query")
    if type(limit) is not int or not 1 <= limit <= 250:
        raise ValueError("Invalid limit")
    if not query.strip():
        return []
    entries, idf = _index()
    query = normalize("NFKC", query).strip().casefold()
    terms, joined = set(_words(query)), _compact(query)
    ranked = []
    for entry in entries:
        row = entry.row
        if row["slug"] == "jupyter-notebook" and notebook_kind(query) != "jupyter":
            continue
        if platform and platform not in row["platforms"]:
            continue
        score = _score(query, joined, terms, entry, idf)
        if score >= 4.0:
            ranked.append((score, entry))
    ranked.sort(key=lambda pair: (-pair[0], pair[1].row["slug"]))
    return [
        {
            **entry.row, "platforms": list(entry.row["platforms"]), "tags": list(entry.row["tags"]),
            "url": _ORIGIN + entry.row["slug"], "useCase": entry.title, "example": entry.example,
            "score": round(score, 2),
        }
        for score, entry in ranked[:limit]
    ]


def recommend(text: str, mode: str, level: int, platform: str) -> Advice | None:
    """A recommendation is advice only, never an install action or prompt mutation."""
    explicit = bool(_REQUEST.search(text))
    if not explicit and mode != "ask":
        return None
    if len(text) > 1000 or "\x60\x60\x60" in text:
        return None
    try:
        hits = search_skills(text, limit=2)
    except (OSError, ValueError, TypeError, KeyError):
        # Preserve ordinary coaching if a packager omitted one of the data files.
        return None
    if not hits:
        return None
    best = hits[0]
    if best["score"] < (9 if explicit else 11):
        return None
    if best["slug"] == "find-skills" and len(hits) > 1 and hits[1]["score"] >= 9:
        best = hits[1]
    if best["category"] == "Security" or best["slug"] == "rea":
        return None
    topic = best["useCase"]
    name = best["name"]
    support = _PLATFORM.get(platform)
    note = "이 도구의 지원 여부와 권한을 먼저 확인해 봐."
    if support and support in best["platforms"]:
        note = "목록에 이 환경이 표시돼 있어. 설치 여부는 확인해 봐."
    if level <= 2:
        tip = f"{name} · {topic}\n예시 “{best['example']}”\n{note}"
    elif level == 3:
        tip = f"{name} · {topic}\n“{best['example']}”"
    else:
        tip = f"{name} · {topic}"
    return Advice("tip", "skills", tip + "\n" + best["url"])


def main():
    parser = argparse.ArgumentParser(description="Search local GHOST skill cards")
    parser.add_argument("query", nargs="?")
    parser.add_argument("--limit", type=int, default=3)
    parser.add_argument("--platform")
    parser.add_argument("--stats", action="store_true")
    args = parser.parse_args()
    if args.stats:
        entries, _ = _index()
        print(json.dumps({
            "skills": len(entries),
            "categories": dict(Counter(item.row["category"] for item in entries)),
            "platforms": dict(Counter(p for e in entries for p in e.row["platforms"])),
            "sourceLinks": sum(bool(e.row["source"]) for e in entries),
            "skillMdLinks": sum(bool(e.row["skillMdUrl"]) for e in entries),
        }, ensure_ascii=False, indent=2))
    elif args.query:
        print(json.dumps(search_skills(args.query, limit=args.limit, platform=args.platform),
                         ensure_ascii=False, indent=2))
    else:
        parser.error("query or --stats required")


if __name__ == "__main__":
    main()

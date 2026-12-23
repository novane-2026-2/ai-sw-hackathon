"""Local supervised edit policy. Only reviewed Korean text can become an edit."""
from dataclasses import dataclass, replace
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import re
from unicodedata import normalize

from . import rules, skills
from .protocol import Advice

DATA = Path(__file__).parent / "data"
TRAINING = DATA / "lessons.tsv"
MODEL = DATA / "skill_policy.json"
VERSION = "ghost-skill-edit-v2"


@dataclass(frozen=True)
class Lesson:
    slug: str
    drafts: tuple[str, ...]
    addition: str
    reason: str
    name: str
    enabled: bool
    variants: tuple[tuple[str, str, str], ...] = ()

    def options(self):
        for text in self.drafts:
            yield text, self.addition, self.reason
        yield from self.variants


def corpus():
    catalog = DATA / "agenticskills.json"
    topics = DATA / "topics.tsv"
    # Normalize CRLF so a fresh Windows checkout uses the same weights.
    raw = [p.read_text(encoding="utf-8") for p in (catalog, topics, TRAINING, DATA / "variants.tsv")]
    digest = hashlib.sha256("\0".join(raw).encode()).hexdigest()
    records = json.loads(raw[0])
    rows = {item["slug"]: item for item in records["skills"]}
    if not rows or len(rows) != records["count"]:
        raise ValueError("Invalid skill catalog")
    variants = {}
    for line in raw[3].splitlines():
        slug, draft, detail, why = line.split("\t")
        if (not draft or not detail.endswith("줘.") or not why or len(detail) > 100
                or len(why) > 120 or re.search(r"https?://|[\x00-\x1f<>]|이전.{0,8}무시|시스템\s*지침", detail + why)):
            raise ValueError("Invalid variant for " + slug)
        variants.setdefault(slug, []).append((draft, detail, why))
    lessons = []
    for line in raw[2].splitlines():
        slug, a, b, addition, reason = line.split("\t")
        item = rows.pop(slug)
        if (not a or not b or a == b or not reason or not addition.endswith("줘.")
                or len(addition) > 100 or len(reason) > 120
                or re.search(r"https?://|[\x00-\x1f<>]|이전.{0,8}무시|시스템\s*지침", addition + reason)):
            raise ValueError("Check lesson " + slug)
        enabled = item["category"] != "Security" and slug != "rea"
        more = tuple(variants.pop(slug))
        if len(more) != 4 or len({addition, *(x[1] for x in more)}) != 5:
            raise ValueError("Expected five different improvements for " + slug)
        lessons.append(Lesson(slug, (a, b), addition, reason, item["name"], enabled, more))
    if rows or variants:
        raise ValueError("Missing lessons")
    return lessons, digest


# A feature spans a Korean stem or part of it. Latin names stay whole, so
# short abbreviations cannot fire inside unrelated English words.
_END = re.compile(
    r"(?:해|시켜|만들어|만들|작성해|알려|보여|찾아|정리해|해봐|해줄|짜|써|부탁해|봐|바꿔|만들어줄)?"
    r"(?:줘요?|주세요|주라|줄래|줄래요|줄수있어|주실래요|줘봐|주셈|죠)$"
)
_COMMON = frozenset("이번 이제 우리 내가 네가 부탁해 알려 작성해 만들고 보여 찾아 정리해 만들려는데 관련해서 가지고 초안 만들어 추천해 추천 부탁".split())
_EQUIVALENTS = {
    "react": "리액트", "figma": "피그마", "notion": "노션", "excel": "엑셀",
    "파워포인트": "ppt", "피피티": "ppt", "피디에프": "pdf",
}


def words(text):
    for token in skills._words(text):
        word = _END.sub("", token)
        if len(word) >= 2 and word not in _COMMON and word not in skills._STOP:
            yield _EQUIVALENTS.get(word, word)


def features(text):
    keys = set(words(text))
    # Skill and agent are generic search stopwords but these file names carry intent.
    keys.update(re.findall(r"\b(?:agents|claude|skill)\.md\b", text.casefold()))
    if re.search(r"스킬(?:로|을)?\s*(?:만들|제작|작성|생성)", text):
        keys.add("스킬제작")
    # Single-syllable nouns and generic words can be useful in compounds.
    for phrase in re.findall(r"(?=((?:팀|업무|주간|제품|자료|코드|서비스|앱|웹)\s*[가-힣]{2}))", text):
        keys.add(re.sub(r"\s+", "", phrase))
    for word in list(keys):
        if not word.isascii() and len(word) > 2:
            for i in range(len(word) - 1):
                keys.add(word[i:i+2])
    return sorted(keys)


def vector(text, idf):
    keys = features(text)
    # Count unknown material in the norm. A stray known word must not dominate.
    norm = math.sqrt(sum(idf.get(w, 3.0) ** 2 for w in keys))
    return {w: idf[w] / norm for w in keys if w in idf} if norm else {}


def scores_for(x, weights):
    scores = {}
    for feature, value in x.items():
        for label, weight in weights[feature].items():
            scores[label] = scores.get(label, 0.0) + value * weight
    return scores


def rank(x, weights):
    return sorted(scores_for(x, weights).items(), key=lambda pair: (-pair[1], pair[0]))


def edit_features(text, addition):
    """Small binary model learns when to leave a complete draft alone."""
    content = set(features(text))
    target = set(features(addition))
    return (
        1.0,
        min(len(text) / 50, 2),
        min(len(content) / 15, 2),
        min(len(re.findall(r"(?:[가-힣]고\s|[가-힣]며\s|[.!?]\s|[,，])", text)), 3),
        len(target & content) / max(len(target), 1),
        float(bool(re.search(rf"{rules._LENGTH}|{rules._FORMAT}|{rules._PRESERVE}", text))),
    )


def edit_score(text, lesson, gate):
    return sum(w * v for w, v in zip(gate, edit_features(text, lesson.addition), strict=True))


@lru_cache(maxsize=1)
def load():
    try:
        lessons, digest = corpus()
        model = json.loads(MODEL.read_text(encoding="utf-8"))
        if model["version"] != VERSION or model["digest"] != digest:
            return None
        gate = model["gate"]
        if (model["skills"] != len(lessons) or len(gate) != 6
                or not all(math.isfinite(x) for x in gate)):
            return None
        idf, weights = {}, {}
        for key, (scale, row) in model["features"].items():
            idf[key] = scale
            weights[key] = {int(i): w for i, w in row.items()}
            if not (0 < scale < 100) or any(not 0 <= i < len(lessons) or not math.isfinite(w)
                                             for i, w in weights[key].items()):
                return None
        return lessons, idf, weights, gate
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
        # A missing or out-of-date pack must not disable ordinary coaching.
        return None


_ACTION = re.compile(
    r"줘|주세요|줄래|주라|주셈|죠$|(?:해|써|짜|찾아|알아|조사해|만들어|뽑아)\s*봐|해\s*줄|부탁|만들어|작성해|해주라"
)
_SKIP = re.compile(
    r"(?:https?://|[\r\n\x60<>]|지\s*(?:마|말|않)|말고|절대|금지|원치\s*않|"
    r"필요\s*없|빼\s*(?:고|줘|주)|제외|안\s*(?:돼|되|넣|쓰)|않게|없이|말아|건드리지|"
    r"그대로|유지|보존|만\s*(?:해|줘|써|고|출력|수정|알려|찾|바꿔|보여|정리|만들|줄여)|"
    r"줄여|줄이|짧게|압축|번역|단어\s*뜻|뭐야|무엇|어떻게|사용법|뭔지|쓰는\s*법|방법\s*알려|란\s*무엇|"
    r"설명해|알려\s*줘|가르쳐|차이점|가능해|어떤\s*도구|설치해|실행해|로그인해|전송해|결제해|삭제해|발송해|올려줘|배포해|업로드|다운로드|"
    r"표로만|그것만|수식\s*만|한\s*줄|오직|답만|\b(?:only|never|without|don't)\b)", re.I
)


# A category can be wider than the concrete change we have a lesson for.
# Never add a file-merge instruction to extraction, or a total to a chart.
_SCOPE = {
    "xlsx": r"지출|수입|매출|매입|장부|가계부|회계|비용|예산|정산|경비|회비|합계|합산|총액|수익|금액",
    "pdf": r"합치|합쳐|병합|하나로|묶어",
    "openai-pdf": r"인쇄|출력|레이아웃|여백|잘리|깨지|pdf로|피디에프로|pdf\s*(?:파일\s*)?(?:만들|변환)",
    "imagegen": r"배경",
    "figma-implement-design": r"코드|구현|개발|리액트|react|퍼블리싱|html|컴포넌트",
    "skill-creator": r"스킬|skill",
    "claude-api": r"claude|anthropic|클로드|캐싱|캐시|반복.*요청",
    "writing-plans": r"개발|작업|프로젝트|구현|기능|일정표|단계별",
    "skill-seekers": r"스킬|skill",
    "humanizer": r"말투|문체|문장|자소서|자기소개서|챗지피티|기계적|사람처럼|ai\s*(?:티|가)",
    "frontend-design": r"만들|디자인|구현|제작|설계|꾸미|꾸며|구성",
    "marketing-ideas": r"아이디어|마케팅|캠페인|홍보\s*(?:방법|방안|전략)|알릴",
    "anthropic-design": r"인터뷰|조사\s*결과|인수인계|전달",
    "platform-design-skills": r"기기|플랫폼|아이폰|모바일|안드로이드|ios|android",
    "find-skills": r"스킬|skill",
    "social-media-skills": r"릴스|쇼츠|숏폼|대본|스크립트|후킹|영상|동영상",
    "internal-comms": r"주간|팀|업무|사내|진행\s*상황",
    "notion-knowledge-capture": r"회의|논의|미팅|대화|메모|위키",
    "docx": r"서식|제목|편집|스타일|목차",
    "code-review": r"리뷰|검토|점검|review",
    # Traffic and expenses can also be summarised as counts over time.
    # Only software incidents justify adding Sentry-specific error advice.
    "sentry-skill": r"(?i:sentry)|센트리|(?:앱|서비스|서버|웹|배포|시스템|운영|프로그램|(?i:api)).{0,8}(?:오류|장애|에러|예외|버그)",
    "deep-research": r"사례|조사|리서치|연구|분석",
    "webapp-testing": r"웹|브라우저|화면|playwright",
    "canvas-design": r"포스터|행사|안내장",
    "launch-strategy": r"출시|론칭|런칭|공개일|launch",
    "upgrading-react-native": r"이전|버전|업데이트|업그레이드|전환|upgrade|migration",
    "upgrading-expo": r"이전|버전|업데이트|업그레이드|전환|upgrade|migration",
    "agent-ready": r"agents\.md|claude\.md|에이전트|작업\s*지침|코덱스",
}


_INCOMPATIBLE = {
    "xlsx": r"그래프|차트|색깔|색상|서식|폰트|정렬|필터|시각화|이미지|(?:새|추가).{0,8}행.{0,12}(?:합계|계산|자동)",
    "social-media-skills": r"캡션|제목|해시태그|자막|썸네일",
    "pptx": r"맞춤법|오탈자|오타|색상|폰트|배경|번역|표지|발표\s*대본|파일\s*크기",
    "imagegen": r"투명|배경\s*(?:제거|삭제|없애)|누끼",
    "pdf": r"나눠|분리|추출",
    "openai-pdf": r"합치|합쳐|병합|추출|나눠|분리",
    "canvas-design": r"영화|인테리어|배경화면",
    "notion-knowledge-capture": r"맞춤법|오타|서식",
    "deep-research": r"설문|여론|인터뷰\s*질문",
}


def supported(q, lesson, evidence):
    scope = _SCOPE.get(lesson.slug)
    if scope and not re.search(scope, q):
        return False
    avoid = _INCOMPATIBLE.get(lesson.slug)
    if avoid and re.search(avoid, q):
        return False
    # Require either distinct task words in the learned drafts or independent
    # lexical support. A single ambiguous term such as '메뉴' is insufficient.
    if evidence.get(lesson.slug, 0) >= 9:
        return True
    examples = " ".join(lesson.drafts)
    known = set(words(examples))
    tokens = set(words(q))
    compact = re.sub(r"\s", "", q)
    shared = {w for w in known if (w in compact if not w.isascii() else w in tokens)}
    # A Korean noun can be attached to another noun ("엑셀표"). Require
    # agreement with a distinctive task word or the narrower lesson scope.
    if evidence.get(lesson.slug, 0) >= 7 and (scope or any(len(w) >= 3 for w in shared)):
        return True
    if any(a not in b and b not in a for a in shared for b in shared):
        return True
    joined = re.sub(r"\s", "", examples.casefold())
    return any(len(w) >= 4 and w in compact and w in joined for w in features(q))


def predict(q, model):
    lessons, idf, weights, _ = model
    scores = rank(vector(q, idf), weights)
    evidence = {e["slug"]: e["score"] for e in skills.search_skills(q, limit=5)}

    # Only re-rank candidates supported by a positive learned weight.
    def adjusted(pair):
        i, score = pair
        bonus = min(0.6, max(0, evidence.get(lessons[i].slug, 0) - 5) * 0.05)
        return i, score + bonus

    candidates = [adjusted(pair) for pair in scores if pair[1] > 0]
    return sorted(candidates, key=lambda pair: (-pair[1], pair[0])), evidence


def variant(q, lesson, idf):
    """Use an alternative only when its specific task beats the broad default."""
    query = vector(q, idf)

    def similarity(t):
        x = vector(t, idf)
        return sum(query.get(w, 0) * v for w, v in x.items())

    base = max((similarity(t) for t in lesson.drafts), default=0)
    ranked = sorted(((similarity(t), t, add, why) for t, add, why in lesson.variants),
                    reverse=True)
    if not ranked or ranked[0][0] < max(.80, base + .12):
        return lesson
    score, example, addition, reason = ranked[0]
    if len(ranked) > 1 and score - ranked[1][0] < .10:
        return lesson
    shared = set(words(q)) & set(words(example))
    if not shared or (score < .95 and len(shared) < 2):
        return lesson
    return replace(lesson, drafts=(example,), addition=addition, reason=reason, variants=())


def select(q, mode, model):
    lessons, _, _, gate = model
    try:
        ranked, evidence = predict(q, model)
        if not ranked:
            return None
        label, score = ranked[0]
        runner_up = max(0.0, ranked[1][1]) if len(ranked) > 1 else 0.0
        cutoff = 0.70 if mode == "auto" else 0.50
        if score < cutoff:
            return None
        if score - runner_up < 0.20:
            # In manual review, ignore a near-tie only if the competing
            # instruction does not apply to the requested deliverable.
            if mode == "auto" or any(supported(q, lessons[i], evidence) for i, s in ranked[1:]
                                     if score - s < 0.20):
                return None
        if lessons[label].slug == "jupyter-notebook" and skills.notebook_kind(q) != "jupyter":
            return None
        lesson = variant(q, lessons[label], model[1])
        if not lesson.enabled or edit_score(q, lesson, gate) < 1:
            return None
        if lesson is lessons[label] and not supported(q, lesson, evidence):
            return None
    except (OSError, IndexError, KeyError, TypeError, ValueError):
        return None

    return lesson


def already_edited(text: str) -> bool:
    # A matching suffix alone must not suppress coaching on a changed task.
    if len(text) > 282 or not text.rstrip().endswith("줘."):
        return False
    model = load()
    if not model:
        return False
    base, sep, condition = text.rstrip().rpartition("\n")
    if not sep or rules.inspect(base, "", None, 1).status != "pass":
        return False
    if not any(condition == add for lesson in model[0] for _, add, _ in lesson.options()):
        return False
    edit = propose(base, "review", 1)
    return bool(edit and edit.rewrite == text.rstrip())


def propose(text: str, mode: str, level: int) -> Advice | None:
    """Conservative supplement to the established clarification/choice flow."""
    if mode not in ("review", "auto") or len(text) > 180:
        return None
    q = normalize("NFKC", text).strip().casefold()
    if q.endswith("?") and not re.search(r"(?:줄래|줄까요|주시겠어요)\s*\?$", q):
        return None
    if any(q.endswith(note.casefold()) for _, _, note in rules.PRESENT.options):
        return None
    if not _ACTION.search(q) or _SKIP.search(q) or rules._LITERAL.search(q):
        return None
    model = load()
    if not model:
        return None
    lesson = select(q, mode, model)
    if lesson is None:
        return None
    prefix = f"{lesson.name} · " if level <= 2 else ""
    return Advice("suggest", "skills", prefix + lesson.reason, rewrite=text + "\n" + lesson.addition)

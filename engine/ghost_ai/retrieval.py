"""On-device latent semantic retrieval. Only reviewed lessons can become advice."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from functools import lru_cache
import json
import math
import re

from . import skill_edits, skills

INDEX = skill_edits.DATA / "semantic.json"
VERSION = "ghost-lsa-1"
# Domain synonyms, never user history. Applied symmetrically to the index and queries.
_TERMS = (
    ("스프레드시트 엑셀", r"엑셀|excel|스프레드시트|구글\s*시트|xlsx"),
    ("회비 납부 여부", r"회비|납부|미납|안\s*낸|회비를?\s*내지"),
    ("발표 자료 ppt", r"발표\s*자료|피피티|pptx?|파워포인트|슬라이드"),
    ("가입 페이지 랜딩페이지", r"사전\s*예약|회원\s*가입|가입\s*페이지|랜딩\s*페이지"),
    ("강연 신청 페이지", r"세미나\s*(?:신청|접수)|강연\s*신청|특강\s*신청"),
    ("경쟁사 비교", r"경쟁\s*(?:업체|제품|서비스|사)|라이벌|대체재"),
    ("가격 요금", r"이용료|얼마|가격|요금|구독료"),
    ("해외 사례", r"해외\s*(?:성공\s*)?사례|외국\s*사례|해외에서\s*성공"),
    ("코드 점검", r"코드\s*리뷰|코드\s*점검|소스\s*검토"),
    ("광고 문구", r"카피라이팅|홍보\s*문구|광고\s*카피|광고\s*문구"),
    ("회의록", r"미팅\s*기록|회의\s*(?:기록|내용|정리)|회의록"),
    ("도표 그래프 차트", r"그래프|차트|도표|막대\s*그림"),
    ("발표자 노트", r"발표자\s*노트|발표\s*멘트|발표자용\s*대본"),
    ("배경 교체", r"배경\s*(?:교체|바꿔)|뒷배경"),
)


def terms(text):
    text = text.casefold()
    expanded = " ".join(words for words, pattern in _TERMS if re.search(pattern, text))
    return set(skill_edits.features(text + " " + expanded))


def documents(lessons):
    topics = {}
    for line in (skill_edits.DATA / "topics.tsv").read_text(encoding="utf8").splitlines():
        slug, title, keywords, _ = line.split("\t")
        topics[slug] = title + " " + keywords.replace("|", " ")
    rows = []
    for item in lessons:
        # Give title and task words more weight than common nouns in explanations.
        counts = Counter()
        for phrase, weight in [(item.name + " " + topics[item.slug], 3)] + [
                (text, 2) for text, _, _ in item.options()] + [
                (line, 1) for _, line, _ in item.variants]:
            for word in terms(phrase):
                counts[word] += weight
        rows.append(counts)
    return rows


def normalize(vector):
    length = math.sqrt(sum(x*x for x in vector.values()))
    return {k:v / length for k,v in vector.items()} if length else {}


def matrix(lessons):
    rows = documents(lessons)
    df = Counter(word for row in rows for word in row)
    idf = {w:math.log((len(rows) + 1) / (n + 1)) for w,n in df.items()}
    vectors = [normalize({k: (1 + math.log(row[k])) * idf[k] for k in sorted(row)}) for row in rows]
    return vectors, idf


@dataclass(frozen=True)
class Hit:
    slug: str
    score: float
    addition: str
    reason: str
    seed: str


@lru_cache(maxsize=1)
def load():
    try:
        model = skill_edits.load()
        if not model:
            return None
        lessons = model[0]
        data = json.loads(INDEX.read_text(encoding="utf8"))
        u = data["basis"]
        if (data["version"] != VERSION or data["digest"] != skill_edits.corpus()[1]
                or len(u) != len(lessons) or data["labels"] != [l.slug for l in lessons]
                or not all(len(row) == 96 and all(math.isfinite(x) and abs(x) <= 1.01 for x in row)
                           for row in u)):
            return None
        vectors, idf = matrix(lessons)
        postings = defaultdict(list)
        for i,row in enumerate(vectors):
            for word, weight in row.items():
                postings[word].append((i,weight))
        if not all(0.00001 < n < 20 for n in data["norm"] + data["scale"]):
            return None
        scaled = [tuple(x/n for x in row) for row,n in zip(u, data["norm"], strict=True)]
        if len(data["scale"]) != 96:
            return None
        if not all(math.isfinite(x) for row in scaled for x in row):
            return None
        return lessons, idf, postings, u, scaled, data["scale"]
    except (OSError, ValueError, TypeError, KeyError, OverflowError, AttributeError):
        return None


def hints(text, limit=3):
    """Fold a new TF-IDF query into the SVD space and rerank with exact task evidence."""
    if not text.strip() or len(text) > 1200 or limit <= 0:
        return []
    index = load()
    if not index:
        return []
    lessons, idf, postings, basis, scaled, scale = index
    words = terms(text)
    q = normalize({w:idf.get(w, 3.5) for w in sorted(words)})
    sims = Counter()
    for word, value in q.items():
        for i,weight in postings.get(word, ()):
            sims[i] += value * weight
    if not sims:
        return []
    projected = [sum(weight*basis[i][j] for i,weight in sims.items()) for j in range(96)]
    length = math.sqrt(sum((v/d)**2 for v,d in zip(projected,scale))) or 1.
    hits = []
    for i, direct in sims.items():
        lesson = lessons[i]
        if lesson.slug == "jupyter-notebook" and skills.notebook_kind(text) != "jupyter":
            continue
        if not lesson.enabled or direct < .065:
            continue
        latent = sum(a*b for a,b in zip(projected, scaled[i]))/length
        if latent < .15:
            continue
        options = list(lesson.options())
        def similarity(option):
            target = terms(option[0])
            return len(words & target) / math.sqrt(max(1, len(target)*len(words)))
        seed, addition, why = max(options, key=similarity)
        score = .40 * direct + .35 * latent + .25 * similarity((seed,))
        if score >= .21:
            hits.append(Hit(lesson.slug, round(score,5), addition, why, seed))
    return sorted(hits, key=lambda v:(-v.score, v.slug))[:min(5,limit)]


# Extra evidence is mandatory before overriding a generic edit with a narrow lesson.
_SPECIFIC = {
    "xlsx": (("미납|안\\s*낸|납부자|납부\\s*여부", "회비"),),
    "landing-page-design": (("사전\\s*예약|가입.{0,10}문구", "가입 페이지"),
                            ("강연|특강|세미나", "강연 신청")),
    "pptx": (("발표자\\s*노트|발표\\s*멘트|발표자용\\s*대본", "발표자 노트"),
             ("차트|그래프|도표", "차트")),
    "competitor-profiling": (("구독료|요금|가격|이용료", "가격"),),
    "deep-research": (("해외.{0,12}사례.{0,8}비교", "해외 사례 비교"),),
}


def specific(text, frame):
    if (frame.restricted or not frame.action or len(text) > 180 or "\n" in text
            or skill_edits._SKIP.search(text) or re.search(r"설명|(?:수정|변경|교체|표시|입력)만", text)):
        return None
    if not any(re.search(p,text) for rules in _SPECIFIC.values() for p,_ in rules):
        return None
    for hit in hints(text):
        if hit.slug == "xlsx" and frame.domain != "xlsx":
            continue
        if hit.slug == "landing-page-design" and not re.search(r"페이지|홈페이지|웹|사이트",text):
            continue
        if hit.slug == "pptx" and frame.domain != "pptx":
            continue
        if hit.slug == "competitor-profiling" and not re.search(r"경쟁|라이벌|타사|비교",text):
            continue
        for pattern, target in _SPECIFIC.get(hit.slug, ()):
            if hit.score >= .25 and target in hit.seed and re.search(pattern,text) and hit.addition not in text:
                return hit
    return None

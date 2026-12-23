"""Offline model picker guidance. App labels are optional, never API identifiers."""
import json
import re
from datetime import date
from pathlib import Path
from unicodedata import normalize

_CATALOG = Path(__file__).with_name("data") / "model_labels.json"
_OFFICIAL = {
    "chatgpt": ("https://help.openai.com/en/articles/",),
    "claude": ("https://support.claude.com/en/articles/", "https://claude.com/changelog/",
               "https://academy.claude.com/tutorials/"),
}


def display_name(platform: str, kind: str, today: date) -> str | None:
    """Fail closed on stale, unverified, ambiguous or missing app metadata."""
    if platform not in _OFFICIAL:
        return None
    try:
        rows = json.loads(_CATALOG.read_text(encoding="utf-8"))
        if not isinstance(rows, list):
            return None
        matches = [r for r in rows if isinstance(r, dict)
                   and r.get("platform") == platform and r.get("kind") == kind]
        if len(matches) != 1:
            return None
        row = matches[0]
        age = (today - date.fromisoformat(row["checkedOn"])).days
        urls, name = row["sources"], row["displayName"]
        if (row.get("verified") is True and 0 <= age <= 30
                and isinstance(urls, list) and urls
                and all(isinstance(u, str) and u.startswith(_OFFICIAL[platform]) for u in urls)
                and isinstance(name, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9 .-]{0,48}", name)):
            return name
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return None


# More specific constraints take precedence over a generic verb such as "요약".
_TASKS = (
    (r"이미지|그림|일러스트|포스터|로고|삽화|사진|썸네일|image|illustration", "image",
     "그림을 만들려면 원하는 장면과 분위기를 직접 그려 주는 도구가 필요해.",
     "기존 그림만 고치려면 이미지 편집 도구로 바꿔 봐."),
    (r"최신|실시간|뉴스|소식|시세|최저가|가격|환율|주가(?:를|가|확인|조회|전망|정보|비교|는|$)|물가|요금|웹검색|latest|news|prices?", "web",
     "예를 들면 오늘 뉴스나 가격은 추론만으로 확인하기 어려워.",
     "출처와 날짜를 확인한 뒤 비교가 복잡하면 추론에 강한 모델로 바꿔 봐."),
    (r"(?:여러(?:개)?|다수|몇개|한꺼번에|[두세네](?:개)?|\d+개)(?:의)?(?:첨부)?(?:파일|문서|자료|pdf|보고서)"
     r"|(?:파일|문서|자료|pdf|보고서)(?:을|를|이|가)?(?:여러|많|한꺼번에|묶음|[두세네]개|\d+개|[두세네]편|\d+편)"
     r"|multiplefiles", "long",
     "파일마다 흩어진 내용을 함께 읽어야 차이를 놓치지 않아.",
     "한 파일의 짧은 부분만 필요하면 빠른 모델로 바꿔 봐."),
    (r"논문|학술지|학술자료|연구자료|(?:긴|장문|두꺼운|방대한|분량이많은|\d+(?:쪽|페이지))"
     r".{0,8}(?:글|문서|자료|pdf|보고서|책|텍스트)|장문요약|장문번역|longdocument|paper", "long",
     "앞에서 설명한 내용과 뒤의 결론을 함께 읽어야 핵심을 놓치지 않아.",
     "초록만 짧게 요약한다면 빠른 모델로 바꿔 봐."),
    (r"맞춤법|띄어쓰기|오탈자|오타|교정|철자|문법검사|spellcheck|proofread", "fast",
     "글자나 띄어쓰기를 고치는 일은 확인할 범위가 작아.",
     "고친 문장의 뜻이 달라지면 추론에 강한 모델로 바꿔 봐."),
    (r"번역|영작|통역|(?:영어|한국어|일본어|중국어|영문|한글)(?:으)?로(?:바꿔|옮|바꾸|변환)|translat", "fast",
     "짧은 문장은 뜻을 다른 언어로 옮기면 돼.",
     "전문 용어나 말투가 어색하면 추론에 강한 모델로 바꿔 봐."),
    (r"코딩|코드|프로그래밍|디버[깅그]|버그|리팩[터토]링|파이썬|자바스크립트|개발할|개발용|"
     r"알고리즘|(?:오류|에러)(?:를)?(?:고|수정|해결|잡)|coding|code|debug|python", "reasoning",
     "오류의 원인을 찾고 고친 부분이 다른 동작에 미칠 영향도 살펴야 해.",
     "간단한 문법만 확인할 땐 빠른 모델로 바꿔 봐."),
    (r"수학|수식|계산|미적분|적분|미분|방정식|확률|통계|증명|기하학|기하문제|산수|연립|함수문제|math", "reasoning",
     "풀이 단계를 차례로 따져야 계산 실수를 찾기 쉬워.",
     "풀이를 짧게 요약할 땐 빠른 모델로 바꿔 봐."),
    (r"(?:조건|기준|요소|항목|제약|대안|선택지|장단점).{0,18}(?:비교|따져|따지|고려|분석|검토|맞|고르|선택|평가|판단|복잡)"
     r"|비교.{0,12}(?:조건|기준|항목)|(?:여러|다중|복잡한|다양한|[두세네]가지|\d+가지)조건|다기준", "reasoning",
     "여러 조건을 하나씩 대조해야 빠뜨린 항목을 찾기 쉬워.",
     "표에서 값 하나만 찾을 땐 빠른 모델로 바꿔 봐."),
    (r"요약|요점|핵심만|줄거리|간추|한줄정리|세줄정리|짧게정리|summar", "fast",
     "짧은 글은 중요한 내용만 골라내면 돼.",
     "원문이 길어져 앞부분을 놓치면 긴 문서를 다루는 모델로 바꿔 봐."),
)

_LABELS = {"fast": "빠른 모델", "reasoning": "추론에 강한 모델", "long": "긴 문서를 다루는 모델",
           "web": "웹 검색", "image": "이미지 생성 도구"}


def model_question(text: str) -> bool:
    q = "".join(normalize("NFKC", text).casefold().split())
    if re.search(r"웹검색(?:을)?(?:하려|어떻게|켜|쓰려)|스킬추천|skills?추천|modelcontextprotocol", q):
        return False
    if re.search(r"모델(?!링)|model(?!ing)|추론형|경량형|어떤ai|무슨ai|ai추천", q):
        return True
    if re.search(r"mcp|스킬|skills?|자동화|업로드", q):
        return False
    # An implied choice ("뭘 써?") needs a recognizable task.
    return (bool(re.search(r"어떤걸|뭘쓰|뭐써|뭘써|뭐가좋|뭘골|뭐로할|뭘로|뭐가나아|뭐쓰", q))
            and any(re.search(pattern, q) for pattern, *_ in _TASKS))


def recommendation(text: str, platform: str) -> str | None:
    """Only handle task-oriented choices, leaving other help topics to the coach."""
    q = "".join(normalize("NFKC", text).casefold().split())
    # A short abstract is a different input from the entire paper.
    if re.search(r"초록만|논문제목만", q):
        q = q.replace("논문", "")
    for pattern, kind, reason, switch in _TASKS:
        if not re.search(pattern, q):
            continue
        if kind == "image" and not re.search(r"생성|만들|만드|그릴|그리|그려|제작|뽑|그림용|이미지용|generate|draw", q):
            continue
        name = display_name(platform, kind, date.today()) if kind in ("fast", "reasoning", "long") else None
        first = f"{_LABELS[kind]}부터 써 봐"
        if name:
            first += f" (예: {name}, 요금제에 따라 없을 수 있어)"
        return f"{first}. {reason} {switch}"
    return None

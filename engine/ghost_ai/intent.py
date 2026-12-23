"""Ephemeral intent slots, independent of provider state. Never persist a draft."""
from dataclasses import dataclass
import re
from unicodedata import normalize

from . import rules
from .protocol import Advice

_MAIL_GOAL = r"문의|면담|일정|약속|미팅|신청|요청|감사|사과|제출|결석|교환|취소|회신|답장|축하|공지|안내|거절|지각|부탁드|초대|협업|휴가|연장|불참|확인|상담|추천서|지원|퇴사|환불|재발급|정정|항의|건의|신고|이의\s*제기|연기|미뤄"
_LOCK = r"지\s*(?:마|말|않)|말고|없이|안\s*(?:넣|쓰|돼)|제외|금지|빼[고줘]|그대로|유지|보존|절대|오직|(?:열|만들기|이름|명단|항목|부분|성명|수식|내용|자|줄|문장)만|\b(?:only|never|without|don't)\b"
_FIELDS = {
    "audience": rules._AUDIENCE, "format": rules._FORMAT,
    "length": rules._LENGTH, "preserve": rules._PRESERVE,
    "purpose": _MAIL_GOAL, "time": r"\d+\s*(?:분|초)|[한두세네]\s*분",
    "source": r"출처|근거|원문|원자료|링크", "tone": r"존댓말|반말|친근|정중|공손|격식|어투|말투",
    "limit": _LOCK,
}
_NUM = re.compile(r"\d+(?:[.,]\d+)*(?:\s*[%분초장자쪽개명원줄])?")


@dataclass(frozen=True)
class Intent:
    domain: str
    goal: str
    known: frozenset[str]
    numbers: tuple[str, ...]
    restricted: bool
    action: bool


def extract(text: str) -> Intent:
    q = normalize("NFKC", rules._LITERAL.sub(" ", rules._FENCED.sub(" ", text))).strip().casefold()
    def has(pattern):
        return bool(re.search(pattern, q))
    known = frozenset(k for k, p in _FIELDS.items() if has(p))
    domain = goal = ""
    if has("엑셀|스프레드시트|excel|xlsx|구글\\s*시트"):
        domain = "xlsx"
        if has(r"이름만|명단만|성명만|출석|대여|대출\s*현황|도서\s*목록|재고\s*목록"):
            goal = "register"
        elif has(r"미납|납부\s*(?:여부|상태)|안\s*낸|내지\s*않|납부자|낸\s*사람|미수금"):
            goal = "dues"
        elif has(r"매출|판매|팔렸") and has(r"(메뉴|항목|제품|상품|품목|지점|요일|월|일|시간대)별"):
            goal = "sales"
        elif has("여행") and has("정산|경비|비용|지출"):
            goal = "expenses"
    elif has(r"메일|이메일|편지|e-?mail"):
        domain = "mail"
        goal = "request" if "purpose" in known else ""
    elif has(rules._PPT):
        domain = "pptx"
        if has(rules._SHORTEN):
            if has(r"시간.{0,9}(?:초과|넘|부족|모자)|제한\s*시간|발표.{0,10}분.{0,20}(?:대본|분)|발표가\s*너무\s*길|(?:대본|발표).{0,22}\d+\s*(?:분|초)"):
                goal = "duration"
            elif has("빽빽|글씨가 많|글이 많|글자가 많|텍스트가 많"):
                goal = "density"
            else:
                goal = "shorten"
    elif has(r"냉장고|냉털|집에\s*있는\s*재료") and has("저녁|메뉴|요리|레시피|밥|반찬"):
        domain = "meal"
        if has(r"(?:냉장고(?:에|속에)?|집에)\s*(?:있는|남은)?\s*(?:식재료|재료|것)(?:들)?(?:만)?(?:로|으로|을|를).{0,30}(?:추천|만들|알려|골라|짜)") and not has(r"[:：,·+]|달걀|계란|두부|양파|고기|김치|토마토|우유|감자|치즈|돼지|소고기|닭|면|빵|사진|첨부"):
            goal = "missing_ingredients"
    elif has("랜딩\\s*페이지|landing page|홈페이지"):
        domain = "web"
    elif has("조사|사례|리서치|논문"):
        domain = "research"
    action = has(rf"{rules._WRITE}|{rules._EDIT}|{rules._SHORTEN}|줘|주세요|주셈|줄래|알고 싶|보고 싶|추천|뽑아|골라|개발하고 싶|만들고 싶")
    restricted = "limit" in known or bool(rules._LITERAL.search(text) or rules._FENCED.search(text))
    return Intent(domain, goal, known, tuple(_NUM.findall(text)), restricted, action)


def targeted(text, frame, level):
    """None defers to generic rules. Pass deliberately rules out a bad fallback."""
    if not frame.action or not frame.goal or len(text) > 1200:
        return None
    if frame.domain == "xlsx" and frame.goal == "register":
        return Advice()
    if frame.restricted or "\n" in text or re.search(r"차트|그래프|번역|방법|설명|오류|어떻게|쓰는 법", text):
        return None
    if frame.goal == "missing_ingredients":
        return Advice("tip", "context", "냉장고에 남은 재료가 뭐야? 재료 이름을 적어야 지금 만들 수 있는 메뉴를 고를 수 있어.")
    if frame.goal == "duration" and "time" not in frame.known:
        return Advice("tip", "constraints", "발표를 몇 분 안에 끝내야 해? 제한 시간을 적으면 슬라이드 장수 대신 대본 길이를 맞출 수 있어.")
    if frame.goal == "dues":
        if re.search(r"필터|체크|열만|구분할 열|납부 여부.{0,10}(?:열|표시|구분)", text):
            return Advice()
        extra = "납부 여부를 구분할 열을 따로 만들고 미납자만 필터링할 수 있게 해줘."
        why = "미납자를 찾으려면 총액보다 납부 상태로 걸러 볼 수 있는 표가 유용해."
    elif frame.goal == "sales":
        key = re.search(r"(메뉴|항목|제품|상품|품목|지점|요일|월|일|시간대)별", normalize("NFKC", text)).group()
        measure = "판매 수량" if re.search(r"몇 개|수량|개수", text) else "매출액"
        extra = f"{key} {measure}을 한눈에 비교하도록 묶어서 집계해줘."
        why = f"전체 합계만으로는 {key} 차이가 안 보여. 비교 기준과 집계 대상을 같이 적어 봐."
    elif frame.goal == "expenses":
        extra = "여행 경비를 항목별로 나누고 각 지출을 누가 결제했는지 표시해줘." if re.search(
            "정산|같이|친구|가족|동행|공동", text) and "혼자" not in text else "여행 경비를 항목별로 나눠 지출 내역을 볼 수 있게 해줘."
        why = "정산할 때는 총액과 함께 결제자를 알아야 해." if "결제" in extra else "어디에 돈을 썼는지 비교할 기준을 적어 봐."
    elif frame.goal == "duration":
        extra = "발표 제한 시간에 맞춰 대본의 반복 설명부터 줄여줘."
        why = "시간이 문제라면 장수보다 실제로 읽을 대본 길이를 정하는 게 좋아."
    elif frame.goal == "density":
        extra = "각 슬라이드의 본문에서 핵심 문구만 남겨 글자 수를 줄여줘."
        why = "글씨가 빽빽할 때는 글꼴 크기보다 장당 글자 수를 줄이도록 요청해 봐."
    else:
        return None
    if extra in text or re.search(r"이미|(?:결제자|집계|반복 설명|핵심 문구|피벗|항목별로 나눠)", text):
        return Advice()
    return rules.suggest(rules.append(text, extra), "format" if frame.domain == "xlsx" else "constraints",
                         level, why, why.split(". ")[-1])

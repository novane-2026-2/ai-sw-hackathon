"""Offline comparison only. No production entry point imports this module."""
import re
from dataclasses import dataclass

from ..ghost_ai.engine import analyze
from ..ghost_ai import rules

AXES = ("목적", "대상", "자료", "조건", "결과 형태")
# Semantic identifiers distinguish different questions within one axis.
CARDS = {
    "subject": ("목적", "발표에서 무엇을 다룰까요?", "주제를 알아야 핵심 내용과 사례를 고를 수 있어요.", ("주제 직접 입력", "후보부터 추천", "기존 자료로 구성")),
    "mail": ("목적", "어떤 용건으로 메일을 보내나요?", "용건에 따라 제목과 맺음말이 달라져요.", ("문의·요청", "일정 조율", "감사·사과", "직접 입력")),
    "appeal": ("목적", "상대에게 어떤 답을 원하나요?", "원하는 조치를 알아야 사실을 추측하지 않고 요청할 수 있어요.", ("근거 설명", "재검토", "절차 안내")),
    "change": ("목적", "코드의 어떤 점을 바꾸고 싶나요?", "목표에 따라 살필 부분과 확인 방법이 달라져요.", ("오류 수정", "속도 개선", "읽기 쉽게 정리", "기능 추가")),
    "study": ("목적", "공부할 때 무엇을 도와드릴까요?", "개념을 익힐 때와 문제를 풀 때는 도움이 되는 방식이 달라요.", ("개념 이해", "문제 풀이", "공부 계획", "복습 퀴즈")),
    "place": ("목적", "어디로 떠날 계획인가요?", "목적지를 알아야 실제 이동 경로를 짤 수 있어요.", ("목적지 입력", "국내 후보 추천", "해외 후보 추천")),
    "report": ("목적", "어떤 내용의 보고서인가요?", "다룰 내용에 따라 근거와 목차가 달라져요.", ("주제 입력", "조사 결과 정리", "업무 진행 보고", "주제부터 추천")),
    "audience": ("대상", "누가 발표를 듣나요?", "청중의 배경에 맞춰 용어 설명과 사례의 깊이를 조절할 수 있어요.", ("처음 듣는 사람", "관련 분야 동료", "평가자")),
    "reader": ("대상", "누구에게 보내는 메일인가요?", "받는 사람과의 관계에 따라 호칭과 말투가 달라져요.", ("학교 관계자", "직장 동료", "외부 담당자", "지인")),
    "slides": ("조건", "발표에서 무엇을 줄일까요?", "장수와 글자 수, 발표 시간은 줄이는 방법이 달라요.", ("장수", "장당 글", "발표 시간")),
    "days": ("조건", "여행 기간은 얼마나 되나요?", "기간을 알아야 하루에 무리 없이 갈 곳을 정할 수 있어요.", ("당일", "1박 2일", "직접 입력", "기간도 추천")),
    "format": ("결과 형태", "정리한 내용을 어떤 형태로 쓸까요?", "어떻게 쓸지에 따라 묶을 항목이 달라져요.", ("핵심 요약", "비교표", "결정 사항", "할 일 목록")),
}
for domain, noun in (("code","코드"), ("report","보고서 자료"), ("study","문제 원문"),
                     ("ppt","발표 원본"), ("mail","메일 원문")):
    CARDS[domain + "_source"] = (
        "자료", f"참고할 {noun}을 어떻게 알려주실래요?" if domain in ("study", "mail") else f"참고할 {noun}를 어떻게 알려주실래요?",
        f"{noun} 없이는 실제 내용을 추측하게 돼요.",
        ("원문 제공", "필요한 부분만 제공", "일반 예시로 설명"))


@dataclass(frozen=True)
class Judgment:
    states: dict
    status: str
    intent: str = ""
    question: str = ""
    reason: str = ""
    choices: tuple = ()
    pass_reason: str = ""


def judge(text, base):
    q = text.strip().lower()
    def has(pattern):
        return bool(re.search(pattern, q))

    state = dict.fromkeys(AXES, "필요 없음")
    missing = {}

    def require(intent, present):
        axis = CARDS[intent][0]
        state[axis] = "있음" if present else "부족"
        if not present:
            missing[axis] = intent

    state["목적"] = "있음"
    audience = has(rules._AUDIENCE + r"|전문가|초보|교사|거래처|직원|어린이|초등|중등|고등|개발자|대표님|사장님|부모|손님|동료|경영진|입문자|일반인|센터")
    limited = has(rules._LENGTH + "|" + rules._PRESERVE + r"|이내|금지|조건|예산|한도|만\s|정중|격식|반말|존댓말|박\s*\d|당일")
    formatted = has(rules._FORMAT + r"|메일|편지|ppt|발표\s*자료|슬라이드|보고서|리포트|표로|목차|대본|퀴즈|문제집")
    for axis, known in (("대상", audience), ("조건", limited), ("결과 형태", formatted)):
        if known:
            state[axis] = "있음"
    source = has(r"[\n:：].{3,}|\x60|def\s|function\s|print\(|=>|\d+\s*[+\-*/=]\s*\d+|[“\"].+[”\"]")
    if source:
        state["자료"] = "있음"
    create = has(rules._WRITE + r"|써[.! ]*$|짜줘|구성해|준비해|계획해|설계해|잡아|뽑아|세워")
    edit = has(rules._EDIT + "|" + rules._SHORTEN + r"|검토|교정|수정|검사|첨삭|풀이|풀어|해결|잡아")
    referenced = has(r"이\s*(?:코드|함수|문제|오류|버그|보고서|메일|자료|글|논문|문서|수식)|아래|다음\s*(?:코드|자료|문제)|첨부|위의|원문|기존|내가\s*쓴|지금\s*쓴")
    plain = has(r"맞춤법|오탈자|띄어쓰기|오타|문법만|뜻이|무슨\s*뜻|뭐야|란\?|정의|방법|하는 법|차이가 뭐|어떻게\s*(?:해|하나요)")
    if base["status"] == "tip" and base["skill"] in ("context", "constraints"):
        return Judgment(state, "tip", reason=base["tip"])
    if plain:
        # Direct questions and spelling fixes do not need an audience.
        pass
    elif has(r"메일|편지|e-mail"):
        purpose = has(r"문의|조율|약속|면담|일정|사과|신청|요청|취소|교환|정정|이의|환불|반품|연장|추천서|제출|부탁드|초대|감사|거절|지원|공지|항의|신고|안내|결석|불참|회신|답장|상담|변경|확인|미팅")
        if edit and referenced and not purpose:
            require("mail_source", source)
        elif create:
            require("mail", purpose or has(rules._DISPUTE))
            if has(rules._DISPUTE) and not has(r"환불|반품|교환"):
                require("appeal", has(rules._DETAIL))
            if not has(r"환불|반품|교환|격식|정중|존댓말|친근|공손"):
                require("reader", audience)
    elif has(rules._PPT + r"|발표"):
        if has(rules._SHORTEN):
            require("slides", has(rules._TARGET + r"|한 장|두 장|세 장|장당|글만|시간만"))
        elif edit and referenced:
            require("ppt_source", source)
        elif create:
            bare = has(r"^(?:내일\s*)?(?:수업용?\s*)?(?:발표용?\s*)?(?:ppt|피피티|발표\s*자료|슬라이드)(?:를|가)?\s*(?:좀\s*)?(?:만들|작성|준비|구성)")
            require("subject", not bare)
            require("audience", audience)
    elif has(rules._CODE + r"|자바|로그인\s*버그|스크립트|디버깅|에러"):
        if edit or has(r"디버깅"):
            require("change", has(r"오류|버그|에러|동작|속도|성능|가독성|리팩|예외|실패|디버깅|최적화|정렬|테스트|반환|출력"))
            require("code_source", source)
    elif has(r"여행|관광|여정|코스"):
        if has(r"일정|동선|코스|계획|루트|여정") and not has(r"여행지\s*추천|어디로|준비물"):
            # An unrecognised noun may be a destination. Ask only for clearly bare itineraries.
            bare = re.sub(r"(?:계획|일정|코스|여행)(?:을|를)?|관광|국내|해외|가족|친구|혼자|저렴한|가성비|당일|주말|하루|이틀|사흘|나흘|일주일|추천|짜줘|동선|경로|만들어줘|부탁해|세워줘|해줘|해봐|해주세요|\d+\s*[일박주]|[\s.!?]", "", q)
            require("place", len(bare) >= 2)
            require("days", has(r"\d+\s*(?:일|박|주)|당일|하루|이틀|사흘|나흘|일주일|주말|반나절|기간.{0,4}추천"))
    elif has(r"보고서|리포트|회의록|조사\s*결과|실험\s*결과"):
        if referenced or has(r"결과로|기반으로|바탕으로|토대로"):
            require("report_source", source)
        elif create and not has(r"양식|예시|템플릿"):
            require("report", not has(r"^(?:업무용?\s*)?(?:보고서|리포트)(?:를)?\s*(?:좀\s*)?(?:써|만들|작성)"))
        if has(r"정리") and not has(r"핵심|요점|요약|결정|할 일|문단|목차|결론") and not limited:
            require("format", has(rules._FORMAT))
    elif has(r"공부|시험|학습|수학|문제|복습|과제|숙제|풀이"):
        if referenced and edit:
            require("study_source", source)
        elif has(r"도와|하고 싶|부탁|공부해"):
            require("study", has(r"계획|일정|암기|풀이|풀어|퀴즈|원리|설명|이해|요약|정리|문제.{0,6}(?:내|만들)"))

    for axis in ("목적", "자료", "조건", "대상", "결과 형태"):
        if axis in missing:
            intent = missing[axis]
            _, question, reason, choices = CARDS[intent]
            return Judgment(state, "clarify", intent, question, reason, choices)
    detailed = (create or edit) and (limited or audience or source) and not plain
    return Judgment(state, "pass", pass_reason="wellSpecified" if detailed else "noCoachingNeeded")


async def candidate(req):
    return judge(req["text"], await analyze(req))

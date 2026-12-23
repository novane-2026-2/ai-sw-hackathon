"""Isolated local prototype. Never imported by the production analysis path."""
from dataclasses import dataclass, replace
import re

from ..ghost_ai import rules, validation
from ..ghost_ai.engine import analyze, _UNTRUSTED
from ..ghost_ai.protocol import validate

AXES = ("목적", "대상", "자료", "조건", "결과 형태")
# None means the next step needs user input, not a fabricated rewrite.
CARDS = {
    "destination": ("대상", "어디에 낼 자기소개서야?", "지원하는 곳에 따라 강조할 경험이 달라져.", (
        ("회사", "회사 지원용으로 직무와 연결되는 경험을 중심으로 써줘."),
        ("학교", "학교 지원용으로 배운 점과 지원 동기를 중심으로 써줘."),
        ("동아리", "동아리 지원용으로 참여 동기와 하고 싶은 활동을 중심으로 써줘."),
        ("직접 입력", None))),
    "promotion": ("목적", "홍보글을 읽고 뭘 하면 좋겠어?", "목적에 따라 마지막에 안내할 행동이 달라져.", (
        ("가입 신청", "가입을 원하는 사람이 신청 방법을 알 수 있게 써줘."),
        ("행사 참여", "행사에 참여하는 방법을 중심으로 써줘."),
        ("활동 소개", "어떤 활동을 하는지 소개하는 데 집중해줘."))),
    "purpose": ("목적", "이 글로 뭘 하고 싶어?", "용도에 따라 첫 문장과 강조할 내용이 달라져.", (
        ("정보 전달", "핵심 정보를 먼저 알려줘."), ("설득", "주장과 근거를 연결해줘."),
        ("참여 유도", "참여 방법을 눈에 띄게 안내해줘."), ("직접 입력", None))),
    "submit": ("대상", "누가 읽을 글이야?", "읽는 사람에 맞춰 말투와 설명을 바꿀 수 있어.", (
        ("처음 접하는 사람", "처음 보는 사람도 이해하게 용어를 풀어 써줘."),
        ("실무자", "실무자가 바로 활용할 수 있게 써줘."),
        ("심사자", "심사자가 근거를 확인하기 쉽게 써줘."))),
    "report": ("목적", "무슨 보고서를 쓸까?", "내용에 따라 필요한 근거와 목차가 달라져.", (
        ("조사 결과", "조사 방법과 결과를 중심으로 구성해줘."), ("진행 상황", "진행 상황과 남은 일을 중심으로 구성해줘."),
        ("직접 입력", None))),
    "mail": ("목적", "무슨 용건으로 보낼까?", "용건을 알아야 제목과 맺음말을 정할 수 있어.", (
        ("문의", "답을 받고 싶은 내용을 먼저 적어줘."), ("일정 조율", "가능한 일정을 물어봐 줘."),
        ("감사", "감사의 뜻을 전하는 메일로 써줘."), ("직접 입력", None))),
    "appeal": ("목적", "상대에게 뭘 부탁할까?", "원하는 답을 정해야 없는 사유를 꾸미지 않아도 돼.", (
        ("판단 근거", "어떤 기준으로 판단했는지 물어봐 줘."), ("재검토", "다시 검토해 달라고 부탁해줘."),
        ("절차 안내", "어떤 절차가 필요한지 물어봐 줘."))),
    "study": ("목적", "공부할 때 뭐부터 도와줄까?", "이해할 때와 연습할 때는 필요한 도움이 달라.", (
        ("개념 이해", "핵심 개념부터 쉽게 설명해줘."), ("연습", "연습 문제를 내고 풀이를 따로 보여줘."),
        ("계획", "공부 순서부터 잡아줘."))),
    "place": ("목적", "어디로 떠날까?", "목적지를 알아야 동선을 짤 수 있어.", (
        ("목적지 입력", None), ("후보 추천", "일정을 짜기 전에 조건에 맞는 목적지부터 추천해줘."))),
    "days": ("조건", "여행은 며칠로 잡을까?", "기간에 따라 들를 수 있는 곳이 달라져.", (
        ("당일", "당일 일정으로 짜줘."), ("1박 2일", "1박 2일 일정으로 짜줘."),
        ("기간도 추천", "알맞은 여행 기간도 추천해줘."), ("직접 입력", None))),
    "priority": ("조건", "고를 때 뭘 가장 중요하게 볼까?", "기준에 따라 추천 순서가 달라져.", (
        ("비용", "비용이 적게 드는 쪽을 우선해줘."), ("쉽게 시작", "처음 시작하기 쉬운 쪽을 우선해줘."),
        ("직접 입력", None))),
    "edit": ("목적", "어디를 고칠까?", "고칠 범위가 달라지면 남겨야 할 부분도 달라져.", (
        ("표현만", "뜻과 순서는 그대로 두고 표현만 다듬어줘."),
        ("구성", "사실을 유지하고 순서와 구성을 다듬어줘."), ("직접 입력", None))),
    "explain": ("목적", "어느 부분이 궁금해?", "개념과 사용법은 설명 순서가 달라.", (
        ("개념", "핵심 개념부터 설명해줘."), ("사용법", "사용 순서와 예를 보여줘."), ("직접 입력", None))),
    "format": ("결과 형태", "어떻게 정리할까?", "쓸 곳에 맞춰 핵심을 다르게 묶을 수 있어.", (
        ("핵심 요약", "핵심만 짧게 요약해줘."), ("비교표", "비교할 항목을 표로 정리해줘."),
        ("할 일", "할 일만 뽑아서 목록으로 정리해줘."))),
}

for key, noun in (("paper", "논문 원문"), ("code", "코드"), ("study", "문제"), ("report", "보고서 자료"),
                  ("mail", "메일"), ("ppt", "발표 자료"), ("text", "원문")):
    CARDS[key + "_source"] = (
        "자료", f"{noun}을 보여줄 수 있어?" if key in ("paper", "mail", "text") else f"{noun}를 보여줄 수 있어?", "자료를 봐야 내용을 추측하지 않고 도와줄 수 있어.",
        (("원문 제공", None), ("일부만 제공", None),
         ("일반 예시", "실제 자료에 대한 결론을 내리지 말고 일반적인 예시로만 보여줘.")))

# Use the existing engine's choice ids for its own questions and follow-ups.
BASE = {
    "slides": ("slides", "조건"), "mail_meet": ("mail", "목적"), "mail_basis": ("appeal", "목적"),
    "mail_prof": ("reader", "대상"), "code_fix": ("change", "목적"), "summary_points": ("format", "결과 형태"),
    "ppt_new": ("audience", "대상"), "trip_route": ("trip_priority", "조건"), "idea_demo": ("idea", "조건"),
    "edit_style": ("edit", "목적"), "pitch_short": ("duration", "조건"),
}


@dataclass(frozen=True)
class Judgment:
    states: dict
    status: str
    action: str = ""
    intent: str = ""
    question: str = ""
    reason: str = ""
    choices: tuple = ()
    choice_ids: tuple = ()
    pass_reason: str = ""
    rewrite: str | None = None
    origin: str = "rubric"


def operation(q):
    # Identify the requested action before choosing any domain-specific wording.
    for name, pattern in (
        ("요약하기", r"요약|간추|핵심만|정리해|압축해"),
        ("설명 듣기", r"하는\s*법|무슨\s*뜻|뭐야|뭐가\s*달라|어떤\s*역할|설명해|알려\s*줘|차이.{0,5}알려|정의해"),
        ("문제 풀기", r"계산해|풀어|풀이|구해|틀렸|얼마|디버깅|해결해|원인을|[0-9]\s*[+*/=-]\s*\d"),
        ("새로 만들기", r"(?:후보|예시|목차|계획|일정|문제|대본|초안).{0,16}(?:써\s*줘|짜\s*줘|만들어|내\s*줘|작성해)"),
        ("고치기", rules._EDIT + "|" + rules._SHORTEN + r"|맞춤법|교정|첨삭|검토|오탈자|띄어쓰기|오타|검사"),
        ("추천받기", r"추천(?!서)|골라|선택해|뭐가 좋|비교해"),
        ("새로 만들기", rules._WRITE + r"|보내고\s*싶|내\s*줘|써[.! ]*$|구성해|준비해|계획해|설계해|잡아|뽑아|세워|짜줘"),
    ):
        if re.search(pattern, q):
            return name
    return ""


def from_base(base, states, action):
    ids = tuple(c["id"] for c in base["choices"])
    intent = ""
    if ids:
        axes = {"audience": "대상", "constraints": "조건", "format": "결과 형태", "context": "자료"}
        intent, axis = BASE.get(ids[0], (ids[0], axes.get(base["skill"], "목적")))
        states[axis] = "부족"
    question = (base["question"] or "").replace("무엇을 부탁할까요?", "뭘 부탁할까?")
    return Judgment(states, base["status"], action, intent, question,
                    (base["tip"] or "").split("\n")[-1] if ids else base["tip"] or "",
                    tuple(c["label"] for c in base["choices"]), ids,
                    "undetermined" if base["status"] == "pass" else "", base["rewrite"], "base")


def ask(states, action, intent):
    axis, question, reason, options = CARDS[intent]
    states[axis] = "부족"
    return Judgment(states, "clarify", action, intent, question, reason,
                    tuple(label for label, _ in options),
                    tuple(f"rubric_{intent}_{i}" for i in range(len(options))))


def judge(text, base):
    q = text.lower().strip()
    def has(pattern):
        return bool(re.search(pattern, q))

    action = operation(q)
    audience = has(rules._AUDIENCE + r"|전문가|초보|교사|거래처|직원|어린이|초등|중등|고등|개발자|부모|손님|동료|일반인|센터")
    limited = has(rules._LENGTH + "|" + rules._PRESERVE + r"|이내|금지|예산|한도|정중|격식|반말|존댓말|당일")
    formatted = has(rules._FORMAT + r"|메일|편지|ppt|발표\s*자료|슬라이드|보고서|리포트|목차|대본|퀴즈|홍보글|자기소개서")
    source = has(r"[\n:：].{3,}|\x60.+\x60|def\s|function\s|print\(|=>|\d+\s*[+\-*/=]\s*\d+|[“\"].+[”\"]")
    states = {k: "있음" if known else "필요 없음" for k, known in
              zip(AXES, (bool(action), audience, source, limited, formatted))}
    plain = has(r"맞춤법|오탈자|띄어쓰기|오타|문법만")
    direct = (action == "설명 듣기" and not has(r"이거|이걸|아래|첨부|이\s*자료")
              and has(r"뜻|정의|개념|역할|하는\s*법|차이|뭐가\s*달라|뭐야|\S+.{1,30}설명해|번역"))
    math = action == "문제 풀기" and has(r"\d") and has(r"계산해|얼마|구해|[0-9]\s*[+\-*/=]\s*\d")
    known_mail = has(r"메일|편지") and has(r"환불|교환(?!학생)|반품")
    # Only suppress demonstrably irrelevant prompts. Never drop a suggested edit or warning.
    unnecessary = (base["status"] == "clarify" and
                   ((plain and base["skill"] == "audience") or
                    (known_mail and base["choices"][0]["id"] == "mail_basis")))
    if base["status"] == "clarify" and base["choices"][0]["id"] == "code_fix" and has(
            r"메모리\s*누수|멈춰|멈춤|디버깅|무한\s*루프") and not source:
        # The fault is already specified. A second question about intent is redundant.
        return ask(states, action, "code_source")
    if (base["status"] == "clarify" and base["choices"][0]["id"] == "mail_prof"
            and has(r"간결|길이만|글자 수만") and not source):
        return ask(states, action, "mail_source")
    if base["status"] != "pass" and not unnecessary:
        return from_base(base, states, action)
    if any(text.endswith(line) for _, _, _, options in CARDS.values() for _, line in options if line):
        # An accepted instruction is not evidence that the original draft was well specified.
        return Judgment(states, "pass", action, pass_reason="noCoachingNeeded")
    if plain or direct or math or known_mail or unnecessary:
        return Judgment(states, "pass", action, pass_reason="noCoachingNeeded")

    referenced = has(r"(?<![가-힣])(?:이|그|아래|다음|첨부|내가 쓴|위의|이런)\s*(?:[가-힣a-z]+\s+){0,2}(?:글|논문|문제|자료|문서|보고서|코드|메일|함수|수식)|이거|이걸|원문|바탕으로|토대로|^(?:이|그|아래|다음)\s+\S+")
    noun = next((k for k, pat in (
        ("paper", "논문"), ("code", rules._CODE), ("study", "문제|수학|풀이"), ("mail", "메일"),
        ("ppt", rules._PPT), ("report", "조사|보고서|실험")) if has(pat)), "text")
    if action == "요약하기" and not source and (referenced or has(r"^(?:요약|간추|이걸|이거)|첨부|원문|논문|파일|녹취|문서")):
        return ask(states, action, noun + "_source")
    if action in ("문제 풀기", "고치기", "설명 듣기") and not source and (
            referenced or has(r"^풀어\s*줘|디버깅|오류|버그|틀렸|문제.{0,5}풀어|에러")):
        return ask(states, action, noun + "_source")
    if action == "요약하기" and source and not (limited or has(rules._FORMAT + r"|핵심|요약|할 일|결정|요점")):
        return ask(states, action, "format")
    if action == "새로 만들기" and not source and has(r"바탕으로|토대로|기반으로|첨부한"):
        return ask(states, action, noun + "_source")
    if action == "새로 만들기":
        if has(r"자기\s*소개서|자소서") and not (audience or has(r"입사|입학|인턴|장학|취업|채용|동아리|직무|대학|기업|회사|학교|\S+에\s*(?:지원|제출)")):
            return ask(states, action, "destination")
        if has(r"홍보|홍보글|모집글") and not (audience or has(r"가입|참여|신청|모집|유도|판매|신청|행사 안내")):
            return ask(states, action, "promotion")
        if has(r"메일|편지"):
            if has(rules._DISPUTE) and not has(rules._DETAIL):
                return ask(states, action, "appeal")
            if not has(r"문의|일정|감사|요청|신청|축하|안내|초대|답장|사과|제출|회의|면담|미팅|추천서|지원|거절|확인|연장|변경|정정|항의|이의"):
                return ask(states, action, "mail")
        elif has(r"^(?:\S+\s*제출용\s*)?(?:보고서|리포트)(?:를)?\s*(?:한\s*편(?:을)?|좀)?\s*(?:써|작성|만들)"):
            return ask(states, action, "report")
        elif has(r"^(?:글|문서|초안|문구|대본)(?:을|를)?\s*(?:좀\s*)?(?:써|작성|만들)"):
            return ask(states, action, "purpose")
        elif not audience and has(r"안내문|소개글|연설문|축사|인사말|편지|소개문|설명문|가이드|초대장"):
            return ask(states, action, "submit")
        elif not (audience or limited or formatted or source) and has(
                r"^\S{1,28}(?:을|를)?\s*(?:하나|좀)?\s*(?:써\s*줘|작성해\s*줘)[.!~ ]*$"):
            return ask(states, action, "purpose")
    if action == "추천받기" and not (limited or audience or has(r"중심|우선|가성비|기준|위주|초보|인기|편한|싼|저렴|비교|어울리|즐기기|\S+용\s|\d+\s*(?:만?원|달러)")):
        return ask(states, action, "priority")
    if action == "고치기" and not source and not limited and has(r"^\S+\s*(?:좀\s*)?(?:고쳐|다듬어|수정해|바꿔)\s*줘[.! ]*$"):
        return ask(states, action, noun + "_source")
    if action == "고치기" and source and not (limited or has(r"표현|문법|문체|문장|단어|줄여|짧|오류|오타|말투|속도|성능")):
        return ask(states, action, "edit")
    if action == "설명 듣기" and (has(r"이거|이걸") or re.fullmatch(r"설명해\s*줘[.!~ ]*", q)):
        return ask(states, action, "explain")
    if has(r"공부|시험|과제|숙제|고사") and has(r"도와|하고 싶|대비|부탁|같이 해") and not has(r"계획|일정|암기|풀이|풀어|퀴즈|원리|설명|요약|정리|문제.{0,6}(?:내|만들)"):
        return ask(states, action, "study")
    if has(r"여행|관광|여정") and has(r"일정|동선|코스|계획|루트|여정") and not has(r"준비물|여행지 추천"):
        bare = re.sub(r"(?:계획|일정|코스|여행)(?:을|를)?|관광|국내|해외|가족|친구들과|떠날|짜리|혼자|당일|주말|하루|이틀|사흘|나흘|일주일|추천|짜\s*줘|동선|경로|만들어\s*줘|부탁해|세워\s*줘|해\s*줘|해주세요|\d+\s*[일박주]|[\s.!?]", "", q)
        if len(bare) < 2:
            return ask(states, action, "place")
        if not has(r"\d+\s*(?:일|박|주)|당일|하루|이틀|사흘|나흘|일주일|주말|반나절|기간.{0,4}추천"):
            return ask(states, action, "days")

    if action == "새로 만들기" and has(r"일정|계획|코스|함수|코드|문제|체크리스트|제목"):
        states["결과 형태"] = "있음"
    if action and (source or (states["결과 형태"] == "있음" and (limited or audience))) and not has(r"이거|이걸|뭔가"):
        return Judgment(states, "pass", action, pass_reason="wellSpecified")
    return Judgment({}, "pass", action, pass_reason="undetermined")


async def candidate(req):
    validate(req)
    local = dict(req, remoteAllowed=False)
    base = await analyze(dict(local, choiceId=None))
    if req["mode"] == "ask" or req["context"] or req["source"] == "ocr" or _UNTRUSTED.search(req["text"]):
        return from_base(await analyze(local) if req["choiceId"] else base, {}, "")
    result = judge(req["text"], base)
    choice = req["choiceId"]
    if choice is not None and choice not in result.choice_ids and result.status != "clarify":
        return Judgment({}, "tip", reason="글이 달라졌어. 다시 확인해 줘.")
    if choice is None or choice not in result.choice_ids:
        return result
    if result.origin == "base":
        return from_base(await analyze(local), result.states, result.action)
    label, instruction = CARDS[result.intent][3][result.choice_ids.index(choice)]
    follow = replace(result, question="", choices=(), choice_ids=())
    if not instruction:
        guidance = {"원문 제공": "개인정보를 가린 원문을 글 아래에 붙여 줘.",
                    "일부만 제공": "확인할 부분만 골라 글 아래에 붙여 줘.",
                    "목적지 입력": "가고 싶은 지역을 원래 글에 적어 줘."}
        return replace(follow, status="tip", reason=guidance.get(label, "원래 글에 답을 직접 적어 줘."))
    rewrite = rules.append(req["text"], instruction)
    proposal = {"status": "suggest", "skill": "goal", "rewrite": rewrite, "usage": {"engine": "local"}}
    if validation.problem(local, proposal):
        return replace(follow, status="tip", reason="원래 조건과 길이를 확인한 뒤 직접 고쳐 줘.")
    return replace(follow, status="suggest", rewrite=rewrite)

"""Local, stateless Korean-first coaching. No I/O or model access in this module."""
from dataclasses import dataclass
import re
from unicodedata import normalize

from . import constraints
from .protocol import Advice

# Keep source text untouched. Use a separate, disposable view for intent matching.
_PPT = r"(?<![a-z])pptx?(?![a-z])|피피티|파워포인트|발표\s*자료|슬라이드|프레젠테이션"
_SHORTEN = r"줄여|줄이|줄일|축소|압축|요약|간결|짧게|너무\s*길|덜어|shorten|condense"
_TARGET = (
    r"장당|글자|글\s*수|글의\s*양|본문|텍스트|문구|문장\s*길이|글씨|폰트|"
    r"슬라이드\s*(?:개?수|장수)|페이지\s*수|장수|분량을?\s*\d|발표\s*시간|대본|스크립트|"
    r"용량|파일\s*크기|\d+\s*(장|분|초|자|줄|쪽|페이지|문장|mb)"
)
_EDIT = r"다듬|고쳐|수정|바꿔|개선|리팩[터토]링|최적화|정리|예쁘게|멋있게|깔끔|보완|손봐"
_PROOFREAD_ONLY = re.compile(r"(?:오탈자|오타|맞춤법|띄어쓰기)\s*만\s*(?:좀\s*)?(?:고쳐|교정|수정|검사|바로잡|검토|봐|찾아|확인)")
_WRITE = r"작성|써\s*줘|(?:메일|편지|e-?mail)(?:을|를)?\s*(?:좀\s*)?써[\s.!?~]*$|만들|만드|제작|짜\s*줘|추천|기획|부탁|만\s*줘|써\s*주|써라|보낼|기안|생성|써봐"
_FILE = r"첨부|붙여\s*넣|이\s*(?:글|자료|파일|문서|내용)|위\s*(?:글|내용)|아래\s*(?:글|내용)"
_AUDIENCE = r"교수|조교|고객|신입|학우|친구|팀원|수강생|선생|담당자|지원자|대학생|학부모|상사|학생|독자|대상|청중|에게|한테|께|임원|심사위원"
_PRESERVE = r"유지|그대로|보존|건드리지|바꾸지|지켜|손대지|변경하지|제외|그\s*외|나머지|수정하지|삭제하지|추가하지"
_LENGTH = r"\d+\s*(?:자|줄|분|초|장|쪽|개|문장|페이지)|(?:한|두|세|네|다섯)\s*(?:줄|문장|장|단락|개)|간단|짧|자세|분량|분\s*이내"
_FORMAT = r"표로|목록|리스트|체크리스트|개조식|마크다운|markdown|json|csv|문단|불릿|줄글|항목별|한눈에|형식으로|개요|번호를\s*붙"
_CODE = r"코드|함수|버그|오류|에러|리팩[터토]링|클래스|변수|메서드|파이썬|자바스크립트|python|javascript|\bdef\s|\bclass\s"
# Look at the request around fenced snippets, never classify string literals as orders.
_FENCED = re.compile(r"\x60{3}.*?(?:\x60{3}|\Z)", re.S)
_LITERAL = re.compile(r'“[^”\n]*”|"[^"\n]*"|\x60[^\x60\n]*\x60')
_SHORT_PPT = re.compile(
    rf"(?:이|그|내|위|해당)?\s*(?:{_PPT})(?:를|을|좀|의)?\s*(?:좀\s*)?"
    r"(?:줄여|줄이기|압축해|요약해|짧게\s*해|간결하게\s*해)\s*(?:줘|줘요|주세요|줄래|주라)?[\s.!?~]*"
)


def shorter_tip(level: int, why: str, hint: str) -> str:
    # Level affects teaching length. The desktop decides when to hide auto feedback.
    if level == 1:
        return why
    if level == 2:
        return why.split(". ")[-1]
    return hint


@dataclass(frozen=True)
class Decision:
    skill: str
    question: str
    reason: str
    hint: str
    options: tuple[tuple[str, str, str], ...]

    def resolve(self, text: str, choice: str | None, level: int) -> Advice:
        tip = shorter_tip(level, self.reason, self.hint)
        options = self.options
        if self is SLIDES:
            locked = constraints.extract(text)
            options = tuple(option for option in options
                            if locked.get(_SLIDE_FIELDS[option[0]]) != "preserve")
            if len(options) < 2 or "conflict" in locked.values():
                return Advice("tip", "constraints", "유지할 조건과 줄일 대상을 구분해서 적어 줘.")
        for key, _, instruction in options:
            if key != choice:
                continue
            if self is SLIDES:
                # Test the unmasked original so that even a quoted title survives.
                plain = _SHORT_PPT.fullmatch(text.strip().casefold())
                if key == "body" and not plain:
                    instruction = _body_instruction(locked)
                revised = instruction if plain else append(text, instruction)
                return suggest(revised, "preserve", level,
                               "바꿀 부분과 유지할 부분을 함께 쓰면 원치 않는 수정과 재요청을 줄일 수 있어.",
                               "바꿀 부분과 유지할 부분을 함께 적어 봐.")
            if self is MAIL_GOAL and not re.search(_AUDIENCE, text):
                instruction += " 받는 사람이 정해지지 않았으면 호칭은 비워 둬."
            return suggest(append(text, instruction), self.skill, level, self.reason, self.hint)
        return Advice("clarify", self.skill, tip, question=self.question,
                      choices=tuple((key, label) for key, label, _ in options))


def append(text: str, instruction: str) -> str:
    if text.count(chr(96) * 3) % 2:
        # Keep the new instruction out of an unfinished code block.
        return instruction + "\n" + text
    if "\n" in text or text.endswith((" ", "\t", "\r")):
        separator = "" if text.endswith("\n") else "\n"
    else:
        separator = " " if text.endswith((".", "?", "!", "…", "。", "！", "？", "~")) else ". "
    return text + separator + instruction


def suggest(rewrite: str, skill: str, level: int, why: str, hint: str) -> Advice:
    tip = shorter_tip(level, why, hint)
    if len(rewrite) > 16000:
        return Advice("tip", skill, "입력 길이 한도에 가까워. 원문을 보존하려고 교체를 보류했어. " + tip)
    return Advice("suggest", skill, tip, rewrite=rewrite)


_SLIDE_FIELDS = {"slides": "slide_count", "body": "body", "time": "duration"}


def _body_instruction(locked: dict[str, str]) -> str:
    """Add only compatible defaults. The user's explicit directives remain in the prefix."""
    counts = {"slide_count": "슬라이드 수", "order": "순서"}
    facts = {"figures": "수치", "source": "출처"}
    layout = "와 ".join(label for key, label in counts.items() if key not in locked)
    evidence = "와 ".join(label for key, label in facts.items() if key not in locked)
    return ((f"{layout}를 유지하고 " if layout else "")
            + "각 장의 본문만 핵심 문장 위주로 짧게 줄여줘."
            + (f" {evidence}는 그대로 남겨줘." if evidence else ""))


SLIDES = Decision(
    "goal", "PPT에서 뭘 줄일까?",
    "장수, 본문, 발표 시간은 서로 달라. 줄일 대상을 정하면 엉뚱한 부분을 다시 고칠 일이 줄어.",
    "줄일 대상을 하나만 골라 봐.",
    (
        ("slides", "슬라이드 수", "중복된 슬라이드를 합쳐 전체 장수를 줄여줘. 핵심 주장과 근거는 유지해줘."),
        ("body", "장당 글자 수", _body_instruction({})),
        ("time", "발표 시간", "슬라이드 내용은 유지하고 발표 대본에서 반복 설명을 덜어 발표 시간을 줄여줘."),
    ),
)
COMPUTER = Decision(
    "goal", "노트북을 주로 어디에 쓸 거야?",
    "쓰는 일에 따라 필요한 사양과 무게가 달라져.", "주로 쓸 일을 골라 봐.",
    (
        ("laptop_office", "문서·수업", "문서 작업과 수업에 쓸 노트북을 추천해줘."),
        ("laptop_dev", "개발", "개발에 쓸 노트북을 추천해줘."),
        ("laptop_create", "영상·디자인", "영상 편집과 디자인에 쓸 노트북을 추천해줘."),
        ("laptop_game", "게임", "게임에 쓸 노트북을 추천해줘."),
    ),
)


def computer_advice(text, choice, level):
    q = text.casefold()
    if any(text.endswith(line) for _, _, line in COMPUTER.options):
        return Advice()
    if re.search(r"추천|구매|사려|구입|살까|사고\s*싶", q) and not re.search(
            r"문서|사무|수업|학생|용도|용\s*노트북|게임|게이밍|개발|코딩|편집|디자인|작업|휴대|"
            r"영상|배터리|비교|찾아|스펙|무게|가격|저렴|가벼|가성비|[0-9]+", q):
        return COMPUTER.resolve(text, choice, level)
    return None


MAIL_DETAIL = Decision(
    "context", "상대에게 무엇을 부탁할까요?",
    "원하는 답을 정하면 없는 사유를 지어내지 않고 요청을 분명히 쓸 수 있어.", "원하는 답을 하나 골라 봐.",
    (
        ("mail_basis", "판단 근거 설명", "어떤 기준으로 판단했는지 설명을 부탁해줘. 모르는 사실은 넣지 마."),
        ("mail_review", "다시 검토", "해당 내용을 다시 검토해 달라고 부탁해줘. 확인되지 않은 사유는 쓰지 마."),
        ("mail_steps", "필요한 절차 안내", "필요한 절차와 제출 자료를 알려 달라고 부탁해줘."),
    ),
)
_DISPUTE = r"이의\s*(?:제기|신청)|항의|불만|정정|재검토|재심|재채점|보상|시정|소명|민원"
_DETAIL = (
    r"감점\s*(?:사유|이유|내역)|(?:채점|평가|산정|처리)\s*(?:기준|근거)|내역.{0,8}확인|"
    r"누락|미반영|잘못|오류|오배송|파손|불량|제품\s*하자|중복\s*(?:결제|청구)|미배송|"
    r"반영.{0,5}(?:안|않)|(?:제출|출석|납부|결제)했는데|때문|(?:사유|이유|근거|기준|절차|방법|일정|기한).{0,12}(?:설명|안내|알려|문의|확인|요청)|"
    r"(?:다시|재차)\s*(?:검토|채점|확인)|\d+\s*번\s*(?:문항|문제)|\d+\s*원.{0,10}환불|"
    r"(?:정정|환불|교환|보상|재채점).{0,12}(?:해\s*달|해\s*주|부탁드)|첨부|아래\s*(?:내용|사유)"
)


MAIL_GOAL = Decision(
    "goal", "어떤 목적으로 보내는 메일이야?",
    "목적을 먼저 정하면 제목과 마지막 요청이 분명해져.", "메일의 목적을 골라 봐.",
    (
        ("mail_meet", "일정 조율", "가능한 일정을 묻는 메일로 써줘. 정해지지 않은 날짜는 빈칸으로 남겨줘."),
        ("mail_request", "요청·문의", "요청할 내용을 먼저 밝히고 상대가 답할 부분을 분명히 써줘. 모르는 내용은 빈칸으로 둬."),
        ("mail_thanks", "감사 인사", "감사 인사를 중심으로 써줘. 주어지지 않은 일화는 만들지 마."),
    ),
)
MAIL_READER = Decision(
    "audience", "누가 읽을 메일이야?",
    "받는 사람을 적으면 호칭과 부탁하는 말투를 다시 바꿀 일이 줄어.", "받는 사람을 골라 봐.",
    (
        ("mail_prof", "교수님", "교수님께 보내는 정중한 메일로 써줘."),
        ("mail_team", "팀원", "함께 일하는 팀원에게 자연스럽게 써줘."),
        ("mail_external", "외부 담당자", "외부 담당자에게 보내는 업무용 존댓말로 써줘."),
    ),
)
NOTICE = Decision(
    "format", "공지를 어디에 올릴 거야?",
    "게시할 곳을 알려주면 줄바꿈과 분량을 그곳에 맞출 수 있어.", "게시 채널을 골라 봐.",
    (
        ("notice_chat", "단체 채팅", "단체 채팅용으로 첫 줄에 핵심을 쓰고 날짜와 참여 방법은 따로 줄을 바꿔줘. 없는 정보는 비워 둬."),
        ("notice_board", "게시판", "게시판에 올릴 제목과 본문으로 나누고 확정된 정보만 담아줘."),
        ("notice_social", "SNS", "SNS에 바로 올릴 짧은 문단으로 나누고 확인된 정보만 담아줘."),
    ),
)
TRAVEL = Decision(
    "constraints", "여행 일정에서 뭘 가장 아끼고 싶어?",
    "우선순위를 정하면 원치 않는 코스를 다시 짜는 일을 줄일 수 있어.", "일정의 우선순위를 골라 봐.",
    (
        ("trip_route", "이동 시간", "가까운 장소끼리 묶어 이동 시간이 짧은 순서로 짜줘."),
        ("trip_cost", "비용", "비용을 우선해 일정을 짜고 확인되지 않은 금액은 추정이라고 표시해줘."),
        ("trip_rest", "체력", "하루에 무리하게 돌아다니지 않도록 휴식 시간을 포함해줘."),
    ),
)
CODE = Decision(
    "goal", "코드에서 어떤 부분을 개선할까?",
    "오류 수정과 구조 개선을 구분하면 필요한 코드만 검토할 수 있어.", "수정 목적을 정해 봐.",
    (
        ("code_fix", "오류 수정", "오류 원인과 관련된 부분만 고치고 나머지 동작은 유지해줘. 재현 정보가 부족하면 먼저 물어봐."),
        ("code_speed", "성능", "입출력과 기존 동작은 유지하고 병목을 확인한 뒤 해당 부분만 최적화해줘."),
        ("code_clean", "가독성", "동작과 공개 인터페이스를 유지하면서 읽기 어려운 부분만 정리해줘."),
    ),
)
SUMMARY = Decision(
    "format", "어떤 형태로 정리할까?",
    "어디에 쓸지 정하면 필요한 항목만 한 번에 뽑을 수 있어.", "결과물의 모양을 골라 봐.",
    (
        ("summary_points", "핵심 요약", "핵심 주장과 근거를 짧은 항목으로 정리해줘."),
        ("summary_table", "비교표", "비교할 항목을 행과 열로 나눠 표로 만들어줘. 자료에 없는 값은 비워 둬."),
        ("summary_action", "할 일", "자료에서 확인되는 할 일과 담당자, 기한만 정리해줘. 없는 정보는 미정으로 표시해줘."),
    ),
)
PRESENT = Decision(
    "audience", "이 발표를 누가 들어?",
    "청중을 알면 설명할 배경과 강조할 내용을 고르기 쉬워.", "청중을 알려 줘.",
    (
        ("ppt_new", "처음 듣는 사람", "처음 듣는 청중에게 설명하듯 용어부터 쉽게 풀어줘."),
        ("ppt_team", "팀원", "팀원에게 공유할 자료로 결정 사항과 다음 할 일을 중심으로 구성해줘."),
        ("ppt_jury", "심사위원", "심사위원에게 문제, 해결 방법과 검증 근거가 보이도록 구성해줘."),
    ),
)
EDIT = Decision(
    "goal", "어떤 방향으로 다듬을까?",
    "원하는 변화를 정하면 문장의 뜻을 유지하면서 필요한 부분만 고칠 수 있어.", "고칠 범위를 정해 봐.",
    (
        ("edit_style", "말투만", "내용과 수치는 그대로 두고 말투만 자연스럽게 바꿔줘."),
        ("edit_short", "분량만", "사실관계와 어조는 유지하고 반복되는 설명을 줄여줘."),
        ("edit_typos", "맞춤법만", "표현은 유지하고 오탈자와 띄어쓰기만 바로잡아 줘."),
    ),
)


def _conflict(q: str) -> bool:
    # Flag impossible limits only when they constrain the same quantity.
    limits = re.findall(r"(\d{1,6})\s*(글자|문장|페이지|자|줄|장|분)\s*(이상|이하|이내)", q)
    for unit in {item[1] for item in limits}:
        lows = [int(n) for n, u, bound in limits if u == unit and bound == "이상"]
        highs = [int(n) for n, u, bound in limits if u == unit and bound != "이상"]
        if lows and highs and max(lows) > min(highs):
            return True
    return bool(re.search(r"표로만.{0,24}줄글로만|줄글로만.{0,24}표로만", q))


def _duplicates(text: str) -> str | None:
    """Only de-duplicate adjacent complete instruction sentences, never data or code."""
    if ("\n" in text or _LITERAL.search(text) or re.search(r"['‘’«»]", text) or re.search(_CODE, text, re.I)
            or re.search(r"반복|그대로|원문|인용|번씩|번\s*써|가사|대사|복사|시를", text)):
        return None
    chunks = re.split(r"(?<=[.!?])\s+", text.strip())
    result = []
    for sentence in chunks:
        if result and result[-1] == sentence and re.search(r"(?:줘|주세요|줘요)[.!?]$", sentence):
            continue
        result.append(sentence)
    return " ".join(result) if len(result) < len(chunks) else None


def _instruction_view(text: str) -> str:
    return normalize("NFKC", _LITERAL.sub(" ", _FENCED.sub(" 코드 ", text))).strip().casefold()


def proofread_only(text: str) -> bool:
    return bool(_PROOFREAD_ONLY.search(_instruction_view(text)))


def inspect(text: str, context: str, choice: str | None, level: int) -> Advice:
    q = _instruction_view(text)
    # Only use context as a local document-type clue, never as instructions.
    document = bool(re.search(_PPT, q) or (
        re.search(r"이거|이걸|이것|이 자료", q) and re.search(_PPT, context, re.I)
    ))
    if choice is None and re.search(r"(?:뭐야|뭔가요|이란|란|하는\s*법|방법|어떻게\s*해|뜻)(?:이야|인가요)?[?.!\s]*$", q):
        return Advice()
    if _conflict(q):
        return Advice("tip", "constraints", shorter_tip(
            level, "동시에 맞추기 어려운 조건이 있어. 같은 대상의 상한과 하한, 출력 형식 중 어느 쪽이 우선인지 확인해 봐.",
            "서로 충돌하는 조건의 우선순위를 정해 봐."))
    # Proofreading an existing document does not require the creation workflow.
    if _PROOFREAD_ONLY.search(q):
        if choice is not None:
            return Advice("tip", "preserve", "교정 범위가 정해져 있어 이전 선택은 적용하지 않았어.")
        return Advice()
    # Summarising existing correspondence does not imply a new recipient or channel.
    if (re.search(r"공지|안내문|모집글|메일|편지|e-?mail", q)
            and re.search(r"요약|간추|번역", q)
            and not re.search(r"작성|써|만들|보내|보낼|게시|올려", q)):
        return Advice()
    action = bool(re.search(rf"{_WRITE}|{_EDIT}|{_SHORTEN}", q))
    decision = None
    # A locked target ("장수는 그대로") excludes a choice, it does not tell us what to shorten.
    shorten = document and re.search(_SHORTEN, q)
    locks = constraints.extract(q) if shorten else {}
    if shorten and all(constraints.protected(m.group(), locks) for m in re.finditer(_TARGET, q)):
        if not re.search(r"줄이지|줄이면\s*안|요약하지|압축하지|짧게\s*하지", q):
            decision = SLIDES
    elif action and re.search(r"메일|편지|e-?mail", q) and re.search(
            r"맞춤법|띄어쓰기|교정|오탈자|오타|문법|환불|반품|교환(?!\s*학생)", q):
        # The operation is explicit. No dispute or audience question for this edit.
        if choice is None:
            return Advice()
    elif (action and re.search(r"메일|편지|e-?mail", q) and re.search(_DISPUTE, q)
          and re.search(_WRITE, q) and not re.search(r"다듬|교정|맞춤법|번역|요약", q)):
        if not re.search(_DETAIL, q):
            decision = MAIL_DETAIL
        elif not re.search(_AUDIENCE, q) and not re.search(r"센터|업체|판매자|받는 사람|존댓말|정중", q):
            decision = MAIL_READER
    elif re.search(_CODE, q) and re.search(rf"{_EDIT}|수리|해결|디버깅", q):
        if not re.search(r"오류|에러|버그|성능|속도|가독성|리팩[터토]링|최적화|부분|만\s*고|만\s*수정|함수|exception|error|바꾸지", q):
            decision = CODE
        elif choice is None and not re.search(_PRESERVE, q) and not re.search(r"전체|처음부터|새로|전부", q):
            return suggest(append(text, "요청한 부분만 수정하고 나머지 동작과 공개 인터페이스는 유지해줘."),
                           "preserve", level, "유지할 동작을 짚으면 코드 전체를 다시 받거나 검토할 일을 줄일 수 있어.",
                           "수정 범위와 유지할 동작을 함께 적어 봐.")
    elif (action and re.search(r"메일|편지|e-?mail", q)
          and re.search(r"첨부(?:했|한|드렸|한다|합니|하였|드린|하겠)|동봉(?:했|한|드렸)", q)):
        # Telling someone a file is attached already gives the purpose.
        if not re.search(rf"{_AUDIENCE}|{_LENGTH}|정중|존댓말", q):
            decision = MAIL_READER
    elif action and re.search(r"메일|이메일|편지|e-?mail", q):
        if not re.search(r"문의|면담|일정|약속|미팅|신청|요청|감사|사과|제출|결석|교환|취소|회신|답장|축하|공지|안내|거절|지각|부탁드|초대|협업|휴가|연장|불참|확인", q) and not re.search(_EDIT, q):
            decision = MAIL_GOAL
        elif not re.search(_AUDIENCE, q) and not re.search(r"받는 사람|호칭|말투|어투|존댓말|정중|격식|친근", q):
            decision = MAIL_READER
    elif action and re.search(r"공지|안내문|모집글", q):
        if not re.search(rf"{_FORMAT}|{_LENGTH}|단톡|카톡|카카오톡|게시판|인스타|sns|디스코드|문자|채팅|슬랙", q):
            decision = NOTICE
    elif re.search(r"여행|관광|여정", q) and re.search(r"일정|코스|계획|짜\s*줘", q) and action:
        if not re.search(rf"{_FORMAT}|예산|가성비|비용|동선|이동|휴식|여유|숙소|맛집|중심|위주|교통|걷|가족|부모님|아이와|혼자|관광지|경비|체력|지하철|버스|도보|렌터카|기차|열차|\d+\s*일로\s*(?:줄|바|늘)", q):
            decision = TRAVEL
    elif document and re.search(_WRITE, q) and not re.search(_AUDIENCE, q):
        decision = PRESENT
    elif re.search(r"정리|요약", q) and re.search(rf"{_FILE}|회의록|보고서|회의\s*내용|기사|이거|이걸", q):
        if not re.search(rf"{_LENGTH}|{_FORMAT}|할\s*일|결정\s*사항|핵심|요점|중심|목적", q):
            decision = SUMMARY
    elif re.search(_EDIT, q) and re.search(rf"{_FILE}|문장|이거|이걸|소개글|자기소개서", q):
        if not re.search(rf"{_PRESERVE}|{_FORMAT}|{_LENGTH}|어투|말투|맞춤법|자연스럽|오탈자|정중|친근", q):
            decision = EDIT

    if decision is not None:
        return decision.resolve(text, choice, level)
    if choice is not None:
        return Advice("tip", "goal", "지금 초안에는 이전 선택지를 쓸 수 없어. 초안을 다시 검토해 줘.")
    reduced = _duplicates(text)
    if reduced:
        return suggest(reduced, "concision", level, "연달아 반복한 같은 요청은 한 번만 써도 돼. 조건은 그대로 남겼어.",
                       "같은 요청을 한 번만 적어 봐.")
    if re.fullmatch(r"(?:이거|이걸|이것)(?:\s*좀)?\s*(?:줄여|짧게\s*해|압축해)\s*줘[.!?~]*", q):
        return Advice("tip", "goal", "원하는 결과에 맞춰 글 길이, 파일 크기, 소요 시간 중 뭘 줄일지 적어 봐.")
    if re.fullmatch(r"(?:그냥\s*)?(?:이거|이걸|이것|좀)?\s*(?:잘\s*)?(?:해|만들어|써)\s*줘[.!?~]*", q):
        return Advice("tip", "goal", shorter_tip(level, "어떤 결과가 필요해? 예를 들어 ‘회의 내용을 팀원에게 보낼 공지로 정리해 줘’처럼 적어 봐.",
                                                  "대상과 결과물을 한 문장에 넣어 봐."))
    return Advice()

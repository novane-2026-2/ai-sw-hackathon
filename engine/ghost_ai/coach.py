"""Local, read-only coaching for explicit GHOST ask requests."""

import re
from typing import NamedTuple
from unicodedata import normalize

from .model_guide import model_question, recommendation


class _Lesson(NamedTuple):
    skill: str
    reason: str
    hint: str
    example: str
    cue: str


_MCP = _Lesson(
    "mcp",
    "MCP는 AI가 외부 도구에 연결하는 표준으로, 같은 자료를 자주 가져올 때 유용해.",
    "지원 여부를 확인하고 필요한 자료에만 읽기 권한을 줘.",
    "팀 문서함에서 이번 주 회의록만 모아 줘.",
    "MCP로 회의록을 읽을 땐 읽기 권한만.",
)
_SKILLS = _Lesson(
    "skills",
    "Skill은 자주 쓰는 작업 순서와 작성 기준을 묶어 다시 쓸 때 유용해.",
    "같은 절차가 반복되면 입력과 결과 형식을 함께 저장해 봐.",
    "회의록을 받으면 결정 사항과 담당자만 표로 정리해 줘.",
    "반복하는 회의록 양식은 Skill로.",
)
_COMPARE = _Lesson(
    "mcp",
    "MCP는 외부 도구를 연결하고, Skill은 반복할 작업 절차를 정리해.",
    "자료를 가져오는 일과 정리하는 일을 나눠 봐.",
    "회의록을 불러올 때는 MCP, 늘 같은 표로 정리할 때는 Skill.",
    "자료 연결은 MCP, 반복 절차는 Skill.",
)
_FILES = _Lesson(
    "context",
    "같은 파일을 자주 쓴다면 현재 도구에서 첨부 자료를 다시 참조할 수 있는지 확인해 봐.",
    "자료를 다시 쓸 수 있다면 파일명과 필요한 범위만 짚어 줘.",
    "첨부한 기획안의 일정표에서 이번 주 할 일만 뽑아 줘.",
    "첨부 파일명과 필요한 쪽만 지정해 봐.",
)
_AUTOMATION = _Lesson(
    "automation",
    "주기적으로 하는 일은 실행 조건과 결과 형식을 정해 두면 자동화하기 쉬워.",
    "예약 기능이 있으면 초안 작성부터 시험해 봐.",
    "매주 금요일에 주간 보고서 초안만 만들고 전송 전에는 확인을 받아.",
    "금요일마다 초안만, 전송은 확인 후.",
)
_SEARCH = _Lesson(
    "search",
    "최근에 바뀌었을 수 있는 정보는 기준일과 원문 출처를 함께 확인해야 해.",
    "검색이 가능하면 날짜와 공식 출처를 요청해 봐.",
    "오늘 기준 신청 마감일을 학교 공지에서 찾아 원문 링크와 함께 알려 줘.",
    "기준일과 공식 링크를 요청해 봐.",
)
_GENERAL = (
    "기본 모델로 시작해 봐. 어떤 일을 할지에 따라 알맞은 모델이 달라져. 예를 들면 조건을 자꾸 놓칠 때 추론에 강한 모델로 바꿔 봐.",
    "기본 모델부터 써 봐. 작업에 따라 필요한 기능이 달라져. 조건을 놓치면 추론에 강한 모델로 바꿔 봐.",
    "기본 모델부터 써 봐. 작업마다 필요한 기능이 달라. 조건을 놓치면 추론형으로 바꿔 봐.",
    "기본 모델부터 써 봐. 작업마다 달라. 조건을 놓치면 추론형을 써 봐.",
    "기본 모델로 시작해. 용도마다 달라. 복잡하면 추론형을 써 봐.",
)
_FORMAT = _Lesson(
    "format",
    "결과를 어디에 붙여 넣을지 정하면 필요한 형식을 고르기 쉬워.",
    "원하는 결과 모양을 예시로 보여 줘.",
    "행사 일정을 날짜, 장소, 준비물 세 열의 표로 만들어 줘.",
    "표라면 열 이름까지 적어 줘.",
)
_PRESERVE = _Lesson(
    "preserve",
    "일부만 고칠 때는 유지할 내용을 적어 두면 다른 부분까지 다시 손볼 일이 줄어들어.",
    "바꿀 부분과 지킬 부분을 같이 적어 봐.",
    "본문만 줄이고 제목과 인용문은 그대로 둬.",
    "본문만 수정, 인용문은 유지.",
)
_AUDIENCE = _Lesson(
    "audience",
    "누가 읽는지 알려 주면 설명의 난이도와 말투를 정하기 쉬워.",
    "독자와 말투를 한 번에 알려 줘.",
    "신입생이 이해할 수 있게 쉬운 존댓말로 설명해 줘.",
    "신입생 대상, 쉬운 존댓말로.",
)
_CONCISION = _Lesson(
    "concision",
    "반복 설명을 덜고 필요한 결과의 범위를 지정하면 불필요하게 긴 답을 줄일 수 있어.",
    "짧게 받고 싶은 부분의 분량을 정해 봐.",
    "배경 설명은 빼고 핵심 결정만 세 줄로 알려 줘.",
    "핵심 결정만 세 줄로.",
)
_DEFAULT = _Lesson(
    "goal",
    "무엇을 위해 어떤 결과가 필요한지 알려 주면 AI가 추측할 부분이 줄어들어.",
    "목적과 원하는 결과물을 한 문장에 담아 봐.",
    "신입생을 초대할 동아리 환영 문자를 두 문장으로 써 줘.",
    "신입생 초대용 문자 두 문장.",
)


def _topic(text: str) -> _Lesson:
    query = normalize("NFKC", text).casefold()
    has_mcp = re.search(r"(?<![a-z])mcp(?![a-z])|model context protocol|엠씨피", query)
    has_skill = re.search(r"(?<![a-z])skills?(?![a-z])|스킬", query)
    if has_mcp and has_skill:
        return _COMPARE
    if has_mcp:
        return _MCP
    if has_skill:
        return _SKILLS
    if re.search(r"업로드|첨부|문서함|자료를?\s*다시|upload", query):
        return _FILES
    if re.search(r"자동화|예약|매일|매주|반복\s*작업|루틴|automate|automation|schedule", query):
        return _AUTOMATION
    if re.search(r"검색|최신|실시간|오늘 기준|출처|원문 링크|search|latest|sources?", query):
        return _SEARCH
    if re.search(r"파일|\bfiles?\b", query):
        return _FILES
    if re.search(r"유지|그대로|일부만|바뀌|보존|건드리|preserve", query):
        return _PRESERVE
    if re.search(r"토큰|짧게|압축|줄이|줄일|간결|분량|너무 길|tokens?", query):
        return _CONCISION
    if re.search(r"독자|청중|대상|말투|존댓말|난이도|audience", query):
        return _AUDIENCE
    if re.search(r"형식|포맷|양식|표로|목록|format|json|markdown", query):
        return _FORMAT
    return _DEFAULT


def teach(text: str, level: int, platform: str) -> tuple[str, str]:
    """Return an example without interpreting a platform name as a capability."""
    if model_question(text):
        return "model", recommendation(text, platform) or _GENERAL[level - 1]
    lesson = _topic(text)
    example = f"예를 들면 “{lesson.example}”"
    if level == 1:
        tip = f"{lesson.reason} {example}"
    elif level == 2:
        tip = f"{lesson.hint} {example}"
    elif level == 3:
        tip = example
    elif level == 4:
        tip = f"“{lesson.example}”"
    else:
        tip = lesson.cue
    return lesson.skill, tip

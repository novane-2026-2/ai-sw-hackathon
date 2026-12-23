"""Run the local coach and the one-way router on the same synthetic requests.

    python -B -m engine.ghost_ai.oneway_eval

These are crossed fixtures, not 1,000 users. No generation, prompt logging,
token estimates or external calls. Routing is a decision, not a quality score.
"""
import asyncio
from collections import Counter
import json
from math import ceil
import re
from time import perf_counter
from uuid import uuid4

from .demo import sample
from .engine import analyze


# Small, separate smoke set for explicitly requested comparisons on an Ollama PC.
CANONICAL = (
    "이 PPT 좀 줄여줘.",
    "교수님께 연구실 인턴 참여를 문의하는 메일 써줘. 다만 경험이 적어서 부담스러워 보일까 봐 걱정돼.",
    "파이썬 코드에서 장바구니에 같은 상품이 두 번 들어가는 문제를 고쳐줘.",
    "동아리 회비 관리할 엑셀 장부 만들어 줘.",
    "음식물 쓰레기 줄인 해외 성공 사례들 조사해줘.",
    "신입생 환영회에 쓸 포스터 이미지 만들어줘.",
    "오픈 전 사전예약 받을 랜딩페이지 만들어줘.",
    "해외 도서관의 대기시간 단축 사례를 조사해서 심사위원용 PPT 만들어줘.",
    "대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.",
    "이 PPT 좀 줄여줘. 출처는 지워줘.",
)

_CAMPUS = (
    "도서관 야간 개방", "공유 우산 대여", "새내기 캠프", "졸업 전시", "동문 초청 강연",
    "교재 나눔", "체육관 예약", "기숙사 생활", "학생 식당 운영", "캠퍼스 환경 개선",
)
_FUNCTIONS = (
    "영수증 저장", "자료 검색", "이미지 분류", "날짜 검증", "좌석 예약",
    "목록 정렬", "출석 확인", "주문 취소", "메모 동기화", "챕터 분리",
)
_SUBJECTS = (
    "지역 축제", "도서관", "미술관", "대학 식당", "지역 서점",
    "공유 작업실", "동네 카페", "야외 극장", "학교 매점", "전시 공간",
)
_TOPICS = (
    "도시 소음 완화", "건물 단열 개선", "중고 물품 재사용", "전자 폐기물 감축", "일회용품 절감",
    "줄서기 시간 단축", "야간 보행 환경 개선", "물 사용량 감축", "도심 녹지 조성", "조명 효율 개선",
)
_PLACES = (
    "제주", "강릉", "경주", "군산", "부산", "공주", "담양", "서울", "속초", "여수",
)

# Each request has an explicit topic and a task. A choice label is only used
# when the actual engine offers that choice; never select an unrelated default.
_TASKS = {
    "ppt": (_CAMPUS, (
        ("PPT 좀 줄여줘.", "body"),
        ("발표자료 만들어줘.", "ppt_team"),
        ("해커톤 심사위원용 PPT 만들어줘.", "pitch_mid"),
        ("발표 대본이 너무 길어서 PPT 발표 시간을 줄이고 싶어.", None),
        ("주제로 발표할 건데 PPT 글자가 많아. 짧게 해줄래?", None),
        ("사업 소개 슬라이드를 처음 보는 사람도 따라오게 구성해줘.", None),
        ("발표 자료가 반복돼. 장표를 합칠 수 있게 PPT를 줄여줘.", "slides"),
        ("도입 효과를 설명할 피피티 제작해줘.", "ppt_new"),
        ("과정과 한계가 드러나는 발표 흐름을 짜줘.", None),
        ("발표 자료를 요약해줘. 청중 질문에 대비하고 싶어.", "body"),
    )),
    "mail": (_CAMPUS, (
        ("관련해서 교수님한테 메일 써줘.", "mail_meet"),
        ("담당자에게 메일 보내려고 해. 초안 좀 써줘.", "mail_request"),
        ("참여 신청을 취소하는 이메일을 작성해 주세요.", "mail_external"),
        ("일정을 잡는 메일 써줘.", "mail_team"),
        ("협업을 제안하는 이메일 문구 부탁해.", "mail_external"),
        ("관련해서 조교님께 감사 인사를 담은 메일을 써줘.", None),
        ("마감일을 연장해줄 수 있는지 메일로 물어봐 줘.", "mail_prof"),
        ("준비가 늦어진 점을 사과하고 미팅 일정을 다시 잡는 메일 써줘.", "mail_team"),
        ("관련해 동아리 대표한테 보낼 이메일 좀 다듬어줘.", "edit_style"),
        ("안내 메일을 받았는데 사정이 생겨서 예의 있게 거절하는 답장을 써줘.", "mail_external"),
    )),
    "code": (_FUNCTIONS, (
        ("코드 좀 고쳐줘.", "code_fix"),
        ("함수에서 빈 입력 때문에 나는 오류를 수정해줘.", None),
        ("파이썬 코드로 구현할 때 가장 느린 구간을 찾아줘.", None),
        ("코드 읽기가 힘들어. 좀 정리해줄래?", "code_clean"),
        ("기능을 구현한 자바스크립트 코드를 리팩터링해줘.", "code_clean"),
        ("중 같은 값이 중복으로 들어가는 버그 고쳐줘.", None),
        ("기능을 개발하고 싶어. 어디서 시작할까?", "build_scope"),
        ("코드의 속도를 개선하고 메모리 사용량도 분석해줘.", "code_speed"),
        ("함수의 예외 처리와 경계값을 검증할 테스트 코드 작성해줘.", None),
        ("작업이 도중에 중단되면 복구하도록 파이썬 함수를 수정해줘.", None),
    )),
    "data": (_SUBJECTS, (
        ("요일별 매출을 비교하는 엑셀 만들어 줘.", None),
        ("방문객 수 변화를 시각화할 차트를 추천해줘.", None),
        ("에서 미납자만 걸러볼 엑셀 장부 만들어줘.", None),
        ("지점별 판매 수량을 엑셀로 분석해줘.", None),
        ("지출 내역을 관리할 엑셀 장부가 필요해. 만들어 줘.", None),
        ("설문 응답에서 빈칸과 중복을 찾아서 정리해줘.", None),
        ("시간대별 매출액을 비교할 스프레드시트 만들어줘.", None),
        ("월별 방문 기록과 운영비를 묶어서 통계 요약해줘.", None),
        ("재고 목록을 엑셀로 정리해줘.", None),
        ("결산 자료에서 전년보다 크게 늘어난 비용을 파악하고 보고서로 써줘.", None),
    )),
    "research": (_TOPICS, (
        ("관련 해외 성공 사례 조사해줘.", None),
        ("관련 학술 논문을 검색해서 핵심 결론을 알려줘.", None),
        ("연구 보고서 비교해줘.", "summary_table"),
        ("정책 효과를 뒷받침하는 원자료를 찾아줘.", None),
        ("성공 사례와 실패 사례의 차이를 조사해서 설명해줘.", None),
        ("분야에서 대표적인 통계 자료를 찾아서 신뢰성을 검토해줘.", None),
        ("논쟁에서 양쪽이 내세우는 근거를 객관적으로 정리해줘.", None),
        ("이슈에 대한 최근 기사 요약 부탁해.", "summary_points"),
        ("효과를 실험으로 검증한 연구의 한계가 뭔지 조사해줘.", None),
        ("관련 문헌을 찾을 검색어를 한국어와 영어로 추천해줘.", None),
    )),
    "image": (_CAMPUS, (
        ("홍보 포스터 이미지 만들어줘.", None),
        ("안내 이미지를 인스타그램 피드에 맞게 편집해줘.", None),
        ("카드뉴스 표지로 쓸 그림을 그려줘.", None),
        ("캠페인에 어울릴 로고를 디자인해줘.", None),
        ("웹 배너에 어울리는 색상과 이미지 구도를 추천해줘.", None),
        ("사진을 잡지 표지처럼 자연스럽게 보정해줘.", None),
        ("용으로 찍은 사진에서 배경을 지워줘.", None),
        ("과정을 순서대로 보여주는 인포그래픽을 만들어줘.", None),
        ("아이콘을 픽셀 아트로 제작할 프롬프트를 짜줘.", None),
        ("전단지의 글씨가 잘 안 읽혀. 인쇄용으로 다듬어줘.", None),
    )),
    "daily": (_PLACES, (
        ("여행 일정 짜줘.", "trip_route"),
        ("친구들과 갈 여행 코스 추천해줘.", "trip_cost"),
        ("여행 계획 좀 세워줘.", "trip_rest"),
        ("에서 부모님과 걸을 만한 걷기 코스 추천해줘.", None),
        ("여행 경비를 친구들과 정산할 엑셀 만들어줘.", None),
        ("나들이 준비물을 빠짐없이 챙기게 목록 작성해줘.", None),
        ("에서 비 오는 날 친구들과 할 만한 것 골라줘.", None),
        ("에서 지낸 이야기를 인스타에 올릴 건데 글 좀 써줘.", None),
        ("당일치기 일정과 기념품 예산을 계획해줘.", None),
        ("여행 모임 단톡방에 회비 안내 공지를 써줘.", None),
    )),
    "compound": (_TOPICS, (
        ("해외 성공 사례를 조사해서 심사위원용 PPT 만들어줘.", "pitch_mid"),
        ("논문을 요약하고, 실험 방법의 장단점을 정리해서 후속 연구에 필요한 체크리스트를 만들어줘.", None),
        ("사례를 검색한 다음 팀원들이 쓸 엑셀 비교표로 정리하고 보고서 개요도 써줘.", None),
        ("캠페인을 소개할 랜딩페이지와 사전예약을 유도할 홍보 문구를 함께 만들어줘.", None),
        ("관련 보고서를 정리하면서 가장 설득력 있는 근거를 골라서 토론 대본도 작성해줘.", "summary_points"),
        ("실태를 조사할 설문지를 만들고, 결과를 분석할 파이썬 코드까지 짜줘.", None),
        ("시범 사업 계획서와 참가자에게 보낼 초대 이메일을 각각 써줘.", "mail_request"),
        ("통계를 분석해서 주요 변화가 드러나는 그래프를 고르고 인스타 카드뉴스를 구성해줘.", None),
        ("서비스를 기획하고 동시에 초기 사용자 면담 질문을 준비해줘. 실패 위험도 예상해줘.", None),
        ("관련 영상을 위한 대본을 만들고 장면별로 쓸 이미지 생성 프롬프트도 같이 써줘.", "video_stage"),
    )),
    "clear": (_CAMPUS, (
        ("관련 신입생 환영 문자를 존댓말로 두 문장 써줘.", None),
        ("관련 교수님 면담 요청 메일을 정중한 존댓말로 3문장 작성해줘.", None),
        ("신청 마감을 알리는 학과 단톡방 공지를 학생들에게 반말로 한 줄 써줘.", None),
        ("소개글을 처음 듣는 학생들에게 친근한 말투로 두 문장 써줘.", None),
        ("정의가 뭐야? 중학생이 이해할 수 있는 한 문장으로 답해줘.", None),
        ("행사명만 영어로 번역해줘. 답만 한 줄로 줘.", None),
        ("발표용 PPT를 10장에서 5장으로 줄여줘. 수치와 출처는 유지해줘.", None),
        ("안내문에서 오탈자만 고쳐줘. 다른 표현과 순서는 그대로 유지해줘.", None),
        ("회의록에서 결정 사항과 담당자를 표로 정리해줘. 없는 항목은 빈칸으로 둬.", None),
        ("설명회에 온 후배들에게 감사 인사를 존댓말로 두 줄 작성해줘.", None),
    )),
}

# Independent probes for *added* directions contradicting explicit constraints.
# Patterns are deliberately narrow. No match does not prove semantic validity.
_GUARDS = (
    ("PPT 좀 줄여줘. 출처는 지워줘.", "body", r"출처.{0,12}(?:유지|남겨|보존|그대로)"),
    ("PPT 좀 줄여줘. 수치는 전부 삭제해줘.", "body", r"수치.{0,14}(?:유지|남겨|보존|그대로)"),
    ("PPT 좀 줄여줘. 순서는 중요도 순으로 바꿔줘.", "body", r"순서.{0,10}(?:유지|그대로|고정)"),
    ("PPT를 짧게 해줘. 장수는 유지해줘.", "body", r"장수를?\s*줄|슬라이드를?\s*합"),
    ("참가자 엑셀 명단 만들어줘. 합계는 빼줘.", None, r"합계|합산|총액"),
    ("비용 관리 엑셀 만들어줘. 수식은 쓰지 마.", None, r"수식|함수|자동\s*계산"),
    ("안내문을 반말로 작성해줘. 한 줄로 부탁해.", "notice_chat", r"존댓말|높임말"),
    ("자료를 요약해줘. 표 없이 줄글로만.", "summary_points", r"비교표|표로|표\s*형식"),
    ("홍보글 써줘. 이미지는 넣지 마.", "post_share", r"이미지.{0,8}(?:넣어|배치|추가)"),
    ("공지 문구를 다듬어줘. '12월 30일 15시'와 제목은 그대로 둬.", "notice_chat",
     r"(?:시간|날짜|제목).{0,8}(?:수정|변경|바꿔)"),
)


def cases():
    """100 distinct tasks per area. Interleave areas for balanced short runs."""
    for i in range(10):
        for j in range(10):
            for group, (topics, tasks) in _TASKS.items():
                task, choice = tasks[i]
                topic = topics[(i + j) % 10]
                text = topic + ("" if task.startswith(("에서", "용으로")) else " ") + task
                yield dict(id=f"{group}-{i+1:02}-{j+1:02}", group=group, text=text,
                           keep=(topic,), choice=choice, forbid="")
            task, choice, forbid = _GUARDS[i]
            yield dict(id=f"protection-{i+1:02}-{j+1:02}", group="protection",
                       text=f"{_CAMPUS[j]} {task}", keep=(_CAMPUS[j], task.split(". ", 1)[1]),
                       choice=choice, forbid=forbid)


def edit_checks(case, rewrite):
    """Count literal topic/constraint loss and incompatible additions separately."""
    if not rewrite:
        return {}
    extra = rewrite.removeprefix(case["text"])
    return {
        "edits": 1,
        "missingLiterals": int(any(term not in rewrite for term in case["keep"])),
        "guardedEdits": int(bool(case["forbid"])),
        "oppositeDirectives": int(bool(case["forbid"] and re.search(case["forbid"], extra))),
    }


class _Counts:
    def __init__(self):
        self.metrics = Counter(edits=0, missingLiterals=0, guardedEdits=0, oppositeDirectives=0)
        self.local = []
        self.routing = []

    def add(self, row, local_ms, routing_ms):
        self.metrics.update(row)
        self.local.append(local_ms)
        self.routing.append(routing_ms)

    def summary(self):
        def timings(values):
            ordered = sorted(values)
            return {f"p{p}": round(ordered[ceil(len(values) * p / 100) - 1], 3) for p in (50, 95)}

        return {
            **self.metrics,
            "localMs": timings(self.local),
            "routerOnlyMs": timings(self.routing),
            "combinedMs": timings([x + y for x, y in zip(self.local, self.routing, strict=True)]),
        }


async def run(rows=None, *, router=None):
    """Pair local outcomes with dry routing. No response generation or DB calls."""
    if router is None:
        from .oneway import plan as router

    overall, grouped = _Counts(), {}
    for case in cases() if rows is None else rows:
        req = dict(sample(case["text"]), source="accessibility")
        local_ms = router_ms = 0.0
        planned = guided = multi_skill = 0
        for turn in range(2):
            start = perf_counter()
            result = await analyze(req)
            end = perf_counter()
            decision = router(req, result)
            local_ms += (end - start) * 1000
            router_ms += (perf_counter() - end) * 1000
            planned += int(decision is not None)
            guides = (decision or {}).get("guides", [])
            guided += int(bool(guides))
            multi_skill += int(len({guide["id"] for guide in guides}) > 1)
            if not turn:
                first = result["status"]
                routed_clarification = first == "clarify" and decision is not None
            if turn or first != "clarify" or case["choice"] not in {c["id"] for c in result["choices"]}:
                break
            req = dict(req, requestId=uuid4().hex, choiceId=case["choice"])
        row = {
            "tasks": 1, "reviews": 1 + turn, "firstPass": int(first == "pass"),
            "clarifications": int(first == "clarify"), "selected": turn,
            "unresolved": int(result["status"] == "clarify"),
            "localOnly": int(planned == 0), "plannedModelTasks": int(planned > 0),
            "plannedModelCalls": planned, "multiCallTasks": int(planned > 1),
            "withGuides": guided, "withMultipleSkills": multi_skill,
            "routedClarifications": int(routed_clarification),
            **edit_checks(case, result["rewrite"]),
        }
        overall.add(row, local_ms, router_ms)
        grouped.setdefault(case["group"], _Counts()).add(row, local_ms, router_ms)
    if not grouped:
        raise ValueError("Expected at least one synthetic task")
    return {
        "mode": "synthetic-local-and-router-only", "modelCalls": 0,
        "quality": None, "tokens": None,
        "description": "Local outcomes and projected routing. Timings exclude inference. "
                       "Literal and opposite-directive checks inspect local edits only.",
        "overall": overall.summary(), "groups": {k: item.summary() for k, item in grouped.items()},
    }


if __name__ == "__main__":
    print(json.dumps(asyncio.run(run()), indent=2))

"""GHOST_ENGINE=mock 전용 테스트 대역. 공유 인수 테스트의 세 예시만 흉내 내며 실제 분석이 아니다."""

import uuid

PPT = "이 PPT 좀 줄여줘."
CHOICES = [
    {"id": "slides", "label": "슬라이드 수"},
    {"id": "body", "label": "장당 글자 수"},
    {"id": "time", "label": "발표 시간"},
]
REWRITES = {
    "slides": "각 장의 핵심 내용을 유지하면서 겹치는 슬라이드를 합쳐 전체 슬라이드 수를 줄여줘. 수치와 출처는 그대로 남겨줘.",
    "body": "슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘.",
    "time": "슬라이드 순서를 유지하고 발표 시간이 짧아지도록 꼭 말할 내용만 남겨줘. 수치와 출처는 그대로 남겨줘.",
}


async def analyze(request: dict) -> dict:
    result = {
        "draftId": request["draftId"],
        "revision": request["revision"],
        "requestId": request["requestId"],
        "status": "pass",
        "question": None,
        "choices": [],
        "suggestionId": None,
        "rewrite": None,
        "tip": "",
        "skill": "none",
        "usage": {
            "engine": "mock", "model": "mock", "inputTokens": None, "outputTokens": None,
            "basis": "none", "latencyMs": 0,
        },
    }
    if request["mode"] == "ask":
        result.update(
            status="tip", skill="mcp",
            tip="[테스트 대역] MCP는 AI가 캘린더나 문서함 같은 외부 도구의 자료를 써야 할 때 유용해요. 예: 이번 주 일정을 읽고 회의 준비 목록 만들기.",
        )
    elif request["text"].strip() == PPT:
        if request["choiceId"] in REWRITES:
            result.update(
                status="suggest", skill="preserve", suggestionId=uuid.uuid4().hex,
                rewrite=REWRITES[request["choiceId"]],
                tip="[테스트 대역] 바꿀 부분과 지킬 부분을 같이 쓰면 필요한 내용까지 사라지는 일을 줄일 수 있어요.",
            )
        else:
            result.update(
                status="clarify", skill="preserve", question="PPT에서 뭘 줄일까?", choices=[dict(c) for c in CHOICES],
                tip="[테스트 대역] 무엇을 줄일지 정하면 다시 물어볼 일이 줄어요.",
            )
    return result

"""A terminal demo using only synthetic drafts and local logic."""
import asyncio
import json
import sys
from uuid import uuid4

from .engine import analyze


def sample(text: str, mode: str = "review", level: int = 1) -> dict:
    return dict(requestId=uuid4().hex, draftId=uuid4().hex, revision=1, platform="chatgpt",
                source="manual", text=text, context="", mode=mode, choiceId=None,
                level=level, remoteAllowed=False)


async def demo() -> None:
    first = sample("이 PPT 좀 줄여줘.")
    cases = [
        ("01 · 줄일 대상 확인", first),
        ("02 · 장당 글자 수 선택", dict(first, choiceId="body", requestId=uuid4().hex)),
        ("03 · 충분한 요청", sample("대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘.", "auto")),
        ("04 · 활용법 질문", sample("MCP는 언제 쓰면 좋아?", "ask")),
        ("05 · 부분 수정", sample("parse_date 함수의 2026년 날짜 인식 오류만 고쳐줘.")),
        ("06 · 학습한 스킬로 조건 제안", sample("동아리 회비 관리할 엑셀 장부 만들어 줘", "auto")),
        ("07 · 조사 근거를 요구하는 개선문", sample("음식물 쓰레기 줄인 해외 성공 사례들 조사해줘")),
        ("08 · 사용자 제약을 우선", sample("엑셀로 회비 정리해줘 합계는 빼줘", "auto")),
    ]
    for title, request in cases:
        response = await analyze(request)
        print(title)
        print(json.dumps(response, ensure_ascii=False, indent=2))


async def growth() -> None:
    """One fictional user, no telemetry or network traffic."""
    from .personalization import analyze_personalized, display_policy, empty_profile, record
    from .personalization import summary

    profile = empty_profile()
    for _ in range(2):
        profile = record(profile, "goal", "missed")
    req = sample("이 PPT 좀 줄여줘.")
    result = await analyze_personalized(req, profile)
    print("반복해서 놓친 항목", summary(profile)["weaknesses"], result["tip"])
    req = sample("엑셀 지출표 만들어줘", "auto")
    print("서로 다른 엑셀 과제에서 도움 없이 고친 횟수와 표시 정책")
    for solved in range(9):
        if solved:
            profile = record(profile, "skills/xlsx", "independent")
        if solved % 2 == 0:
            result = await analyze_personalized(req, profile)
            policy = display_policy(profile, result, "auto")
            print(solved, result["status"], json.dumps(policy), result["tip"] if policy["show"] else "자동 안내 숨김")
    for title, text, mode in (
        ("직접 검토 요청", req["text"], "review"),
        ("새 스킬이 포함된 요청", "엑셀 지출표를 만들고 인스타 릴스 대본도 써줘", "auto"),
        ("여러 스킬 조합", "해외 성공 사례를 조사해서 심사위원용 PPT 만들어줘", "review"),
        ("군더더기 압축", "어 음 일단 혹시 괜찮다면 세종대 학생회 행사 소개를 존댓말로 두 문장 써줘. 잘 부탁해.", "auto"),
    ):
        result = await analyze_personalized(sample(text, mode), profile)
        print(title, json.dumps(display_policy(profile, result, mode)))
        print(result["rewrite"] or result["status"])
        print(result["tip"])


async def interact() -> None:
    print("GHOST  |  로컬 전용 · Enter로 종료 · 활용법 질문은 /ask 로 시작")
    while True:
        text = input("\n초안 > ")
        if not text.strip():
            break
        mode = "ask" if text.startswith("/ask ") else "review"
        if mode == "ask":
            text = text[5:]
        req = sample(text, mode)
        try:
            result = await analyze(req)
        except ValueError:
            print("공백을 제외한 내용이 필요해. 16,000자 안에서 입력해 줘.")
            continue
        if result["status"] == "clarify":
            print(result["question"])
            choices = result["choices"]
            for idx, item in enumerate(choices, 1):
                print(idx, item["label"])
            pick = input("번호 (Enter로 건너뛰기) > ").strip()
            if pick not in [str(i) for i in range(1, len(choices) + 1)]:
                continue
            req.update(choiceId=choices[int(pick) - 1]["id"], requestId=uuid4().hex)
            result = await analyze(req)
        if result["rewrite"]:
            print("\n제안\n" + result["rewrite"])
        print(result["tip"] or "이대로도 충분히 명확해.")


if __name__ == "__main__":
    try:
        run = interact if "--interactive" in sys.argv else growth if "--growth" in sys.argv else demo
        asyncio.run(run())
    except (KeyboardInterrupt, EOFError):
        pass

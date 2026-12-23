"""Inspect synthetic drafts and choices locally. No score, model or real user input."""
import asyncio
from collections import Counter
from unittest.mock import patch

from engine.ghost_ai import oneway
from engine.ghost_ai.demo import analyze, sample

CASES = {
    "과제": [
        "사회 수행 과제 어케 시작하지",
        "세계사 과제 초안좀 써주라",
        "과재 보고서 한 쪽 써죠",
        "실험 과제인데 결론만 2줄로 줄여줘 수치 건드리지 마",
        "내 과제 문법만 봐줘 내용은 그대로 둬",
        "환경 과제 ppt 만들어주셈",
        "조별 과제 발표는 7분이야 순서 짜줘",
        "숙제인데 28 나누기 4가 몇이야?",
        "통계 과제 표 3개는 빼지 말고 글만 줄여줘",
        "과제 안내문 요약 부탁해용",
        "내일 낼 독후감 과제 도와줄랭",
        "과제 제목 3개만 뽑아줘 주제는 쓰레기 줄이기야",
    ],
    "자소서": [
        "자소서 첨 쓰는데 감이 안와",
        "자기소개서 한 편 써줄래",
        "카페 알바 자소서 400자로 써줘",
        "자소서 맞춤법만 봐 주라",
        "인턴 지원 자소서에서 숫자는 절대 바꾸지 말고 줄여줘",
        "자기 소개서에 단점은 어케 써?",
        "자소서 경험 안 지어내고 다듬어줘",
        "대외활동 자소서 지원동기 3문장만 써주셈",
        "자소서 문장 고쳐죠",
        "전공 바꾼 얘길 자소서에 넣을까 말까",
        "장학금 자기소개서 도입부 추천좀",
    ],
    "메일": [
        "교수님한테 성적 정정 메일 써주라",
        "팀장님께 일정 변경 메일 써",
        "메일 좀 써줄랭",
        "배송이 4일 늦어서 판매자에게 환불 메일 써줘",
        "교환 요청 메일 정중하게 부탁해",
        "받은 메일 번역만 해줘",
        "메일 오타만 봐줘 제목은 손대지 마",
        "동아리 신입한테 첫 모임 안내 메일 2문장 써 줘",
        "교수님한테 보낼 이멜 써죠",
        "면접 불참 메일에 사유는 빼고 써줘",
        "회의록 첨부했다는 메일 한 줄 써줘",
    ],
    "코드": [
        "파이썬 코드 에러남 살려줘",
        "코드 좀 고쳐주라",
        "이 함수 이름 안 바꾸고 속도만 높여줘",
        "자바스크립트에서 2 === '2' 결과가 뭐야?",
        "파이썬 print(3+4) 결과만 알려줘",
        "내 코드에서 주석만 번역하고 변수명 유지해",
        "리액트 버튼 누르면 화면이 하얘져 왜이래",
        "노트북에서 셀 실행 순서 꼬였어",
        "코드 리뷰 해주셈",
        "SQL 쿼리 만들어줘 삭제는 절대 하지 마",
        "코드 짜죠 리스트 중복 제거 순서 유지해야돼",
    ],
    "공부": [
        "분수 덧셈을 초등학생한테 설명해줘",
        "영단어 외우는 법 좀",
        "미분 공부 계획짜줘",
        "9 곱하기 17은 얼마임?",
        "근의 공식만 알려주라",
        "토익 2주 남았고 하루 40분 가능해 공부 계획 짜줘",
        "영어 문장 읽는 연습 어케해",
        "한국사 공부 스케쥴 부탁해",
        "고등학생용 확률 퀴즈 세 개 정답은 빼줘",
        "일본어로 고맙습니다가 뭐야",
        "공부할때 쓸 노트북 80만원 이하 추천좀",
    ],
    "여행": [
        "여행 계획 좀 짜주라",
        "경주 당일치기 여행 코스 추천해죠",
        "친구랑 부산 2박 3일 여행 일정 짜줘",
        "제주 가족 여행인데 렌터카 없이 일정 짜줘",
        "강릉 여행 예산 20만원 안 넘게 해줘",
        "도쿄 여행 4일 일정에서 디즈니는 빼줘",
        "혼자 가는 여행지 추천좀",
        "여행 일정 3박 4일에서 2박 3일로 줄여줘",
        "부모님이랑 갈 국내 여행지 세 곳만 알려줘",
        "서울 여행 지하철만 이용하고 하루 두 곳만 돌게 짜줘",
        "여행 짐 목록 체크리스트로 부탁해",
    ],
    "일상": [
        "오늘 저녁 뭐먹지",
        "계란 2개로 만들 음식 알려주라",
        "친구한테 생일 축하 문자 반말로 두 문장 써줘",
        "비 올 때 운동화 말리는 법은?",
        "노트북 하나 사려는데 추천해주라",
        "고마워 다음에 또 보자",
        "장보기 목록 정리좀 해죠",
        "세탁기에서 냄새 나는데 어케해",
        "아이스커피 영어로 뭐라 그래?",
        "동생한테 사과 문자 짧게 써줘",
        "15분 뒤가 몇 시지 지금 3시야",
    ],
    "사진": [
        "이 사진 좀 봐주라",
        "이거 왜이래ㅠㅠ",
        "사진 글자만 옮겨 줘",
        "이 이미지 속 영어 한국어로 번역해줘",
        "이 사진 설명좀 해죠",
        "캡처에 뜬 오류 해결해줘",
        "사진에 있는 수학 문제 풀어줘",
        "여기 배경만 지워줘",
        "이거 고쳐줘",
        "이 사진 뭐야?",
        "사진에 없는 내용은 지어내지 말고 보이는 것만 설명해",
    ],
    "PDF": [
        "첨부 pdf 좀 봐줘",
        "이거 요약 부탁해여",
        "논문 초록만 두 문장으로 정리해줘",
        "PDF 7쪽에서 수치만 찾아줘",
        "이 pdf 전체 핵심 요약해죠",
        "문서 표와 숫자만 정리해줘",
        "이 pdf 읽어줘",
        "논문 3~5페이지 요약 좀",
        "이거 3줄로 요약해줘",
        "이 문서 전체 요약해줘 표 빼지 마",
        "첨부 PDF 결론만 영어로 번역해줘",
    ],
}
ATTACHED = {"사진": "ghost-attachment:image=1,pdf=0", "PDF": "ghost-attachment:image=0,pdf=1"}


async def inspect():
    counts = Counter()
    seen = set()
    for group, drafts in CASES.items():
        for text in drafts:
            assert text not in seen
            seen.add(text)
            req = dict(sample(text, "review"), context=ATTACHED.get(group, ""), source="accessibility",
                       remoteAllowed=False)
            result = await analyze(req)
            counts[result["status"]] += 1
            rows = [(req, result)]
            for option in result["choices"]:
                follow = dict(req, choiceId=option["id"])
                rows.append((follow, await analyze(follow)))
                counts["choices"] += 1
            print(len(seen), group, result["question"] or result["status"], end=" ")
            for request, row in rows:
                planned = oneway.plan(request, row) is not None
                assert not (planned and request["context"])
                counts["planned"] += planned
                rewrite = row["rewrite"] or ""
                if rewrite:
                    suffix = rewrite.removeprefix(text) if rewrite.startswith(text) else "원문 대조 " + rewrite
                    print((request["choiceId"] or "-") + ("*" if planned else ""), suffix.replace("\n", " / "), end=" ")
                elif planned:
                    print("*", end=" ")
            print()
    assert len(seen) == 100
    print(dict(counts))


if __name__ == "__main__":
    with patch("engine.ghost_ai.provider.complete", side_effect=AssertionError("offline")):
        asyncio.run(inspect())

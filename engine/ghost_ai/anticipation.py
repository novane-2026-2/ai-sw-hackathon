"""Rank possible next revisions from local examples. These are hypotheses, not probabilities."""
from dataclasses import replace
import re

from . import intent, retrieval, rules

PITCH = rules.Decision(
    "constraints", "발표 시간은 얼마나 돼?",
    "시간을 정하면 시연과 설명에 쓸 분량을 맞출 수 있어.", "발표 시간을 먼저 정해 봐.",
    (("pitch_short", "3분", "발표를 3분 안에 끝내도록 장별 예상 시간을 배분해줘. 시연이 있다면 그 시간도 포함해줘."),
     ("pitch_mid", "5분", "발표를 5분 안에 끝내도록 장별 예상 시간을 배분해줘. 시연이 있다면 그 시간도 포함해줘."),
     ("pitch_long", "7분", "발표를 7분 안에 끝내도록 장별 예상 시간을 배분해줘. 시연이 있다면 그 시간도 포함해줘."),
     ("pitch_free", "미정", "시간에 맞춰 빼도 되는 설명과 꼭 남길 내용을 구분해줘.")),
)
IDEA = rules.Decision(
    "constraints", "아이디어를 고를 때 무엇을 가장 중요하게 볼까?",
    "평가 기준을 정해야 후보를 다시 추리는 일을 줄일 수 있어.", "선정 기준부터 정해 봐.",
    (("idea_demo","현장 시연","현장에서 바로 보여 줄 수 있는 시연 장면을 함께 제안해줘."),
     ("idea_software","소프트웨어만","추가 장비 없이 소프트웨어만으로 구현할 수 있는 후보로 좁혀줘."),
     ("idea_original","참신성","기존 해결책과 다른 점이 무엇인지 아이디어마다 설명해줘.")),
)
VIDEO = rules.Decision(
    "format", "어디에 보여줄 영상이야?",
    "시청 환경에 따라 화면 비율과 첫 장면이 달라져.", "영상을 보여줄 곳을 정해 봐.",
    (("video_mobile","모바일 숏폼","세로 화면을 기준으로 첫 장면부터 핵심이 드러나게 구성해줘."),
     ("video_stage","행사장 화면","멀리서 봐도 핵심 문구가 읽히는 가로 화면으로 구성해줘."),
     ("video_product","제품 사용법","실제 사용 순서대로 화면에서 누를 곳과 결과를 보여줘.")),
)

SOCIAL = rules.Decision(
    "goal", "글을 본 사람이 뭘 하면 좋겠어?",
    "같은 홍보글도 목표에 따라 첫 문장과 끝맺음이 달라져.", "독자의 다음 행동을 정해 봐.",
    (("post_join", "참가 신청", "참여하는 이유를 첫 줄에 쓰고 마지막에 신청 방법을 안내해줘. 미정인 정보는 빈칸으로 둬."),
     ("post_share", "친구에게 공유", "누구와 함께 가면 좋을지 먼저 보여주고 친구에게 공유하도록 자연스럽게 마무리해줘."),
     ("post_announce", "일정 공지", "일시와 장소를 바로 찾을 수 있게 정리하고, 주어지지 않은 정보는 빈칸으로 둬.")),
)
PROJECT = rules.Decision(
    "goal", "개발의 어느 단계부터 도와줄까?",
    "지금 막힌 지점을 정하면 아이디어 설명부터 다시 읽을 필요가 없어.", "필요한 개발 단계를 골라 봐.",
    (("build_scope", "기능 기획", "사용자가 겪는 불편부터 짚고 첫 시연에 꼭 필요한 기능을 좁혀줘."),
     ("build_design", "기술 설계", "입력부터 결과까지 처리 단계별로 필요한 기술과 선택 이유를 설명해줘."),
     ("build_demo", "작동하는 예제", "핵심 기능을 확인할 수 있는 실행 예제와 테스트 방법을 함께 제시해줘.")),
)

# Example input → a plausible correction someone might otherwise have to type.
# Every correction is attached to a real choice. No generated choice is applied implicitly.
_EXAMPLES = {
    "body": ("장표가 복잡한 PPT 좀 줄여줘","장수는 그대로 두고 본문만 줄여줘."),
    "time": ("발표 리허설 끝나기 전에 시간이 다 돼 PPT 줄여줘","발표 대본을 더 짧게 해줘."),
    "slides": ("슬라이드가 중복돼 이 PPT 좀 줄여줘","서로 비슷한 장만 합쳐줘."),
    "ppt_new": ("발표 자료 기획 소개 수업","처음 듣는 사람도 이해하게 써줘."),
    "ppt_jury": ("해커톤 공모전 경진대회 피칭 데모데이 창업","심사위원이 성과를 바로 알 수 있게 해줘."),
    "ppt_team": ("프로젝트 회의 준비 공유 진행 상황","다음에 할 일을 중심으로 바꿔줘."),
    "summary_action": ("회의록 회의 메모 프로젝트","담당자랑 기한도 정리해줘."),
    "summary_table": ("비교 조사 보고서 두 결과 차이","차이가 보이게 표로 정리해줘."),
    "summary_points": ("기사 요약 이 글 핵심","핵심 주장부터 보여줘."),
    "code_clean": ("코드 정리 읽기 어렵다","동작은 바꾸지 말고 읽기 쉽게 해줘."),
    "code_fix": ("코드 잘 안돼 이상해 고쳐","문제가 생긴 부분만 고쳐줘."),
    "trip_route": ("여행 일정 코스 계획","장소 사이 이동을 줄여줘."),
    "notice_chat": ("동아리 공지 작성","단톡방에 바로 붙여 넣게 짧게 써줘."),
    "mail_request": ("교수님 메일 요청","상대가 뭘 답하면 되는지 명확하게 해줘."),
    "mail_prof": ("면담 학과 수업 연장 과제","교수님께 보내는 말투로 바꿔줘."),
    "edit_style": ("문장 다듬기 말이 어색해","내용은 그대로 두고 말투만 바꿔줘."),
    "pitch_short": ("해커톤 공모전 발표 시간","발표 시간 안에 시연도 넣어야 해."),
    "idea_demo": ("해커톤 아이디어 추천","현장에서 바로 시연할 수 있는 걸로 골라줘."),
    "idea_original": ("아이디어 공모전 기획","기존 서비스와 뭐가 다른지도 알려줘."),
    "video_mobile": ("홍보 영상 행사 소개 영상","휴대폰에서 보기 좋게 바꿔줘."),
    "video_product": ("앱 제품 서비스 기능 튜토리얼","실제로 어떻게 쓰는지 보여줘."),
    "post_join": ("인스타 행사 홍보글 동아리 행사 참여", "참가 신청으로 이어지게 써줘."),
    "post_announce": ("인스타 공지 소식 일정 홍보", "언제 어디로 가야 하는지 먼저 알려줘."),
    "build_design": ("인공지능 AI 기능 개발하고 싶어", "어떤 기술을 어디에 써야 하는지도 알려줘."),
    "build_demo": ("해커톤 앱 만들고 싶어", "직접 돌려 볼 예제로 보여줘."),
}


def decision(text, frame):
    if not frame.action or frame.restricted or len(text) > 240 or "\n" in text:
        return None
    if (re.search(r"인스타|SNS|페이스북", text, re.I)
            and re.search(r"행사|축제|동아리|모임", text) and re.search(r"홍보\s*(?:글|문구)|게시글", text)
            and not re.search(r"신청|일정|공유|참가|참여|유도|모집|릴스|영상|사진|줄여|고쳐|교정|다듬", text)
            and not frame.known.intersection({"limit","length","tone"})):
        return SOCIAL
    if (len(text) < 70 and re.search(r"(?:\bai|앱|어플|프로그램|서비스|챗봇|웹사이트)(?:을|를)?\s*(?:개발하고|만들고)\s*싶", text, re.I)
            and not re.search(r"설계|실행|코드|기획|도구|스택|방법|예제|사용법|추천|아이디어|테스트|분석|언어|자료|설명",text)):
        return PROJECT
    if re.search(r"해커톤|공모전|데모데이|경진대회", text):
        if (frame.domain == "pptx" and not frame.goal and "audience" in frame.known
                and "time" not in frame.known and not re.search(r"시간|장별|장수|[0-9]+\s*장|표지|사진|자료 조사|사례|비교|그림|차트|대본", text)):
            return PITCH
        if (re.search(r"아이디어.{0,8}(?:추천|뽑아|내줘|찾아|제안)", text)
                and not re.search(r"현장|시연|참신|신박|소프트웨어|SW|구현|장비|검증|비교|차별|기준", text)):
            return IDEA
    if (re.search(r"(홍보|소개|제품|행사|서비스|앱)\s*영상", text)
            and not re.search(r"숏폼|쇼츠|인스타|릴스|유튜브|행사장|가로|세로|틱톡|대본|스토리보드|사용법|모바일|화면|순서|영상 편집", text)
            and "length" not in frame.known):
        return VIDEO
    return None


def completed(text):
    """A selected option is already the correction. Don't open a second popup."""
    for group in (PITCH, IDEA, VIDEO, SOCIAL, PROJECT, rules.PRESENT):
        for _, _, line in group.options:
            if not text.endswith(" " + line):
                continue
            base = text[:-len(line)-1]
            if group is rules.PRESENT:
                return rules.inspect(base, "", None, 1).question == group.question
            return decision(base, intent.extract(base)) is group
    return False


def anticipate(text, advice, level):
    if advice.status != "clarify" or level > 2 or len(text) > 640:
        return advice
    query = retrieval.terms(text)
    ranks = []
    for key, _ in advice.choices:
        if key not in _EXAMPLES:
            continue
        seed, future = _EXAMPLES[key]
        keys = retrieval.terms(seed)
        overlap = len(query & keys)
        if overlap and future not in text:
            ranks.append((overlap / (len(query)*len(keys))**.5, future))
    if not ranks:
        return advice
    score, best = max(ranks)
    if score < .13:
        return advice
    return replace(advice, tip="예상 후속 요청 · “" + best + "”\n" + advice.tip)

"""Local coaching from counts only. No file access or content inference."""
import re
from unicodedata import normalize

from .protocol import Advice
from .rules import Decision

_METADATA = re.compile(r"ghost-attachment:image=([0-9]+),pdf=([0-9]+)")


def parse(context: str) -> tuple[int, int] | None:
    match = _METADATA.fullmatch(context)
    if not match:
        return None
    return int(match[1]), int(match[2])


IMAGE = Decision(
    "goal", "이 이미지로 뭘 하고 싶어?",
    "같은 이미지라도 원하는 일에 따라 살펴볼 부분이 달라져.", "이미지로 할 일을 골라 봐.",
    (
        ("image_error", "오류 해결", "첨부 이미지에서 오류를 확인하고 해결 방법을 알려줘.\n하려던 일: [직접 입력]"),
        ("image_text", "글자 옮겨 적기", "첨부 이미지의 글자를 줄바꿈 그대로 옮겨 적어줘. 안 보이는 글자는 [판독 불가]로 표시해줘."),
        ("image_explain", "내용 설명", "첨부 이미지에 보이는 내용을 쉽게 설명해줘. 보이지 않는 내용은 추측하지 마."),
        ("image_design", "디자인 의견", "첨부 이미지의 배치와 색상, 글자 가독성을 살펴보고 개선할 점을 알려줘."),
    ),
)
PDF = Decision(
    "constraints", "PDF에서 어디까지 볼까?",
    "필요한 범위를 정하면 관련 없는 내용은 줄일 수 있어.", "PDF에서 볼 범위를 골라 봐.",
    (
        ("pdf_all", "전체 요약", "첨부 PDF 전체를 읽고 핵심 내용을 요약해줘."),
        ("pdf_part", "특정 부분", "첨부 PDF에서 지정한 부분만 정리해줘.\n확인할 쪽이나 항목: [직접 입력]"),
        ("pdf_numbers", "표와 숫자만", "첨부 PDF에서 표와 숫자만 뽑아줘. 단위와 출처 쪽수를 함께 적어줘."),
    ),
)

_IMAGE = re.compile(r"사진|이미지|캡처|캡쳐|스크린샷|그림|화면")
_PDF = re.compile(r"pdf|논문|문서|보고서")
_SCOPE = re.compile(
    r"전체|전부|모든\s*(?:쪽|페이지)|처음부터\s*끝|전문(?:을|만|요약)|"
    r"\d+\s*(?:쪽|장|절|페이지|p\b)|(?:페이지|chapter|p\.)\s*\d+|"
    r"(?:첫|마지막|특정|해당|지정한)\s*(?:장|쪽|부분|페이지)|서론|본론|결론|초록|목차|부록|"
    r"표와\s*(?:숫자|수치)|(?:표|숫자|수치|그림|그래프|도표)(?:만|를|을|에서)|"
    r"(?:부분|항목|단락|문단|구간|챕터|섹션)(?:만|을|에|의)|관련\s*내용만"
)
# Let unrelated work continue through the usual engine, even with attachments present.
_VAGUE = re.compile(
    r"(?:이거|이걸|이것|여기|이게|이미지|이상해|이래|이러지|이|좀|한번|한장|두장|첨부했어|올렸어|보냈어|"
    r"어떡해|어떡하지|뭘|할지|해봐|읽어|뭔가|첨부된|첨부한|첨부|파일|자료|내용|보고서|보고|"
    r"사진|그림|캡처|캡쳐|스크린샷|화면|문서|논문|pdf|을|를|로|으로|에서|은|는|"
    r"봐|보자|확인|검토|분석|해결|도와|어떻게|문제|고쳐|어떡|왜|어때|뭐야|뭔지|어떤지|뭐|하지|해야|"
    r"되나요|되나|돼|할까|(?:할|줄)수있(?:어|을까|니|나요)|줘|해|주세요|주라|줄래|주실래요|알려|부탁|합니다|요|잘|처리|하다|"
    r"help|please|look|check|this|image|[.!?~,ㅋㅠㅜ…])"
)
_CLEAR = re.compile(
    r"번역|옮겨|전사|추출|베껴|읽어|설명|묘사|인식|텍스트|글자|문자|ocr|해석|풀어|풀이|계산|"
    r"오류|에러|버그|원인|고쳐|수정|해결법|디자인|피드백|평가|색상|배치|배경|잘라|지워|"
    r"비교|찾아|무슨\s*뜻|요약|정리|영어로|한국어로|바꿔|말해|translate|describe|extract"
)


def advice(text: str, counts: tuple[int, int], choice: str | None, level: int) -> Advice | None:
    images, pdfs = counts
    if not (images or pdfs):
        return None
    if any(text.endswith(note) for group in (IMAGE, PDF) for _, _, note in group.options):
        return Advice()
    q = normalize("NFKC", text).strip().casefold()
    short = re.sub(r"\s+", "", q)
    # NFKC converts compatibility jamo such as ㅠ into conjoining jamo.
    short = re.sub(r"[큐ᅮ]+(?=[.!?~, …]*$)", "", short)
    vague = bool(short and not _VAGUE.sub("", short))
    image = bool(images and _IMAGE.search(q))
    pdf = bool(pdfs and _PDF.search(q))
    summary = re.search(r"요약|정리|간추|핵심|요점|summari", q)
    other_task = re.search(r"메일|ppt|슬라이드|코드|여행", q)
    if pdfs and (pdf or not image) and (vague or (summary and not other_task)):
        if _SCOPE.search(q):
            return Advice()
        return PDF.resolve(text, choice, level)
    if images and not pdf and vague and "읽어" not in q:
        return IMAGE.resolve(text, choice, level)
    if (image or pdf or re.search(r"이거|이걸|이것|첨부", q)) and (_CLEAR.search(q) or _SCOPE.search(q)):
        return Advice()
    return None

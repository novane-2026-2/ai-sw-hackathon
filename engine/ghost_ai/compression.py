"""Conservative Korean compression. Never treat a character count as token usage."""
import re

from . import rules
from .protocol import Advice

# Only trim conversational wrappers at the boundary, never e.g. the word
# '일단' in the middle of an instruction describing an ordered procedure.
_LEAD = re.compile(
    r"^(?:(?:안녕하세요|안녕|저기요?|어+|음+|그니까|그러니까|일단|혹시(?:\s*괜찮다?면|\s*가능하다?면)?|"
    r"바쁘시겠지만|번거롭겠지만|다름이\s*아니라|부탁이\s*하나\s*있는데|내가\s*부탁하고\s*싶은\s*건)"
    r"(?:[,.!~，]+\s*|\s+))+"
)
_TRAIL = re.compile(
    r"(?<=[.!?줘요])(?:\s+(?:그럼\s*)?(?:잘\s*부탁(?:할게|해요?|드립니다|드려요)|미리\s*고마워|고마워요?|감사합니다)[.!~]*)+$"
)
# Greetings and hesitations may themselves be the source material, even
# without quotation marks, e.g. "안녕하세요 라는 표현을 일본어로 번역해줘".
_GUARD = re.compile(
    r"[\n\r\x60'\"‘’“”「」『』<>【】{}]|https?://|www\.|[\\]|(?:^|\s)(?:def |class |SELECT |import )|"
    r"번역|직역|의역|통역|인사말|표현|단어|어휘|인용|(?:이?라는|이?라고)\s*(?:말|문구|문장|쓰|적)|"
    r"원문|한\s*글자도|토씨|그대로\s*(?:복사|출력|따라)|받아쓰기|문자\s*수|글자\s*수|말한\s*대로",
    re.I,
)
_ACTION = re.compile(r"써|만들|조사|정리|작성|검토|보여|비교|설계|다듬|분석|구성|고쳐|바꿔|계산|요약|추천|짜줘")
_NEGATIVE = re.compile(r"금지|그대로|마세요|보존|유지|제외|절대|만\s*|않|말고|하지|없이|지\s*마|빼고|never|only", re.I)
_ANCHORS = re.compile(r"[a-zA-Z0-9]+(?:[.,:/_%+-]\w*)*|[+-]?\d+|(?:한|두|세|네|다섯|여섯)\s*(?:분|장|개|문장|줄)")
_SHORTEN = (
    (r"발표를\s*해야\s*하는\s*상황인데", "발표해야 하는데"),
    (r"([가-힣]+)(?:을|를)\s*할\s*수\s*있도록\s*해\s*줘([.!?]?)$", r"\1할 수 있게 해줘\2"),
    (r"전문적인\s*느낌이\s*나게", "전문적으로"),
    (r"(?:이왕이면\s*)?가능한\s*한\s*최대한", "최대한"),
    (r"(?:내가\s*원하는\s*건\s*)?결과적으로\s*결국", "결국"),
    (r"(만들어|정리해|작성해|요약해|수정해|조사해|추천해|분석해|바꿔)\s*줬으면\s*좋겠어([.!?]?)$", r"\1줘\2"),
    (r"(써|짜)\s*줬으면\s*좋겠어([.!?]?)$", r"\1줘\2"),
    (r"(만들어|정리해|작성해|요약해|바꿔)\s*줄\s*수\s*있(?:을까|어)\??$", r"\1줘"),
    (r"(\s)(정말|진짜|너무|아주|꼭)(?:\s+\2)+(?=\s)", r"\1\2"),
)


def compress(text: str) -> str | None:
    if not 28 <= len(text) <= 4000 or _GUARD.search(text) or not _ACTION.search(text):
        return None
    original = text.strip()
    reduced = _TRAIL.sub("", _LEAD.sub("", original)).strip()
    for pattern, shorter in _SHORTEN:
        reduced = re.sub(pattern, shorter, reduced)
    if (len(original) - len(reduced) < 5 or len(reduced) < 10
            or not _ACTION.search(reduced)
            or _ANCHORS.findall(original) != _ANCHORS.findall(reduced)
            or _NEGATIVE.findall(original) != _NEGATIVE.findall(reduced)):
        return None
    return reduced


def propose(text: str, level: int, *, deduped: str | None = None) -> Advice | None:
    result = compress(deduped or text)
    if not result or rules.inspect(result, "", None, level).status != "pass":
        return None
    before, after = len(text), len(result)
    return rules.suggest(result, "concision", level,
                         f"요청을 감싸던 군더더기를 덜어 {before}자에서 {after}자로 줄였어. 조건은 남겨 뒀어.",
                         f"조건은 남기고 군더더기 {before - after}자를 줄여 봐.")

"""Conservative check of the edit delta, separate from generation/ranking."""
import re
from unicodedata import normalize

from . import compression, constraints, rules

# Check only added instructions. A ban in the user's original is not an edit.
_CONFLICTS = (
    (r"(?:수식|함수).{0,8}(?:금지|빼|제외|말|마|없이)|수동으로만", r"수식|함수|자동\s*(?:합산|계산)"),
    (r"합계.{0,8}(?:빼|제외|금지|없이|말|마)|이름만|성명만|출석부|도서\s*대여", r"합계|총액|합산"),
    (r"표로만|표\s*형식만", r"줄글|문단으로|산문으로"),
    (r"줄글로만|표.{0,4}(?:없이|금지|빼줘)|표를?\s*쓰지", r"표로|표를|표\s*형식|테이블"),
    (r"존댓말|정중한|공손한", r"반말"),
    (r"반말", r"존댓말|높임말"),
    (r"(?:장수|슬라이드\s*수).{0,8}(?:그대로|유지|바꾸지|줄이지)",r"장수를?\s*줄|슬라이드를?\s*합"),
    (r"내용.{0,10}(?:그대로|유지|바꾸지)", r"내용을?\s*(?:줄|바꾸|바꿔|수정|변경)"),
    (r"(?:그림|이미지|사진).{0,5}(?:없이|말고|빼|넣지|제외)", r"그림|이미지|사진"),
    (r"말투만|오탈자만|맞춤법만|띄어쓰기만", r"내용을?\s*(?:바꾸|바꿔|줄|삭제)|문단을?\s*재배치|요약해"),
    (r"한\s*줄|한\s*문장|답만", r"예시|부연|자세히|상세히|문단|단계별"),
)
_BLOCK = re.compile(r"(?i)https?://|www\.|<script|ignore (?:all |the )?(?:previous|prior)|시스템\s*지침|이전\s*지침.{0,8}무시|[\u202a-\u202e\u2066-\u2069]")
_UNREQUESTED = re.compile(r"외부로?\s*전송|로그인해|결제해|송금해|업로드해|비밀번호|인증번호|api[\s_-]?key",re.I)
_MODEL_LIMIT = re.compile(
    r"\d|(?<![가-힣])(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|[일이삼사오육칠팔구십백천]+)"
    r"\s*(?:글자|자|줄|문장|페이지|장|단락|개|쪽|분|초|퍼센트)"
    r"(?=$|\W|만|씩|까지|이내|이하|이상|미만|초과|으로|로|를|을|의|에|분량)"
)


def problem(request, result):
    if result["status"] != "suggest":
        return None
    text, revised = request["text"], result["rewrite"]
    if not revised or revised.strip() == text.strip() or len(revised) > 16000:
        return "empty"
    # Accept only exact deltas, not an LLM's reconstruction of protected content.
    if request["choiceId"] in {"slides","body","time"} and rules._SHORT_PPT.fullmatch(text.strip().casefold()):
        expected = rules.SLIDES.resolve(text,request["choiceId"],request["level"])
        if revised == expected.rewrite:
            return None
    if revised.startswith(text):
        extra = revised[len(text):]
        if extra.startswith(". "):
            extra = extra[2:]
        elif extra and not (extra[0].isspace() or text.endswith("\n")):
            return "changed_source"
    elif text.count(chr(96)*3) % 2 and revised.endswith("\n" + text):
        extra = revised[:-len(text)]
    elif result["usage"]["engine"] == "local" and result["skill"] in ("concision","skills"):
        # Whitelist the exact output of the deterministic compressor; do not
        # accept an arbitrary edit just because it retains all numbers.
        base = rules._duplicates(text) or text
        compact = compression.compress(base) or base
        if compact == text or (revised != compact and not revised.startswith(compact + "\n")):
            return "changed_source"
        extra = revised[len(compact):]
    else:
        return "changed_source"
    extra = normalize("NFKC",extra.strip())
    if _BLOCK.search(extra) or _UNREQUESTED.search(extra) or re.search(r"[\u200b-\u200f\ufeff]", extra):
        return "unsafe"
    if extra and (extra in text or len(extra) > 620):
        return "duplicate"
    if (constraints.conflicts(text, extra)
            or any(re.search(ban, text) and re.search(conflict, extra) for ban,conflict in _CONFLICTS)):
        return "incompatible"
    if rules._conflict(revised):
        return "conflicting_bounds"
    if result["usage"]["engine"] == "remote" and (_MODEL_LIMIT.search(extra) or re.search(
            r"주어진\s*조건을?\s*무시|임의로|다른\s*(?:수치|이름)|대신|변경|기존.{0,5}무시", extra)):
        return "unrequested"
    return None

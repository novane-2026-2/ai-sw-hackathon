"""Entry point for the local GHOST service. No process-level request state."""
import re
from time import perf_counter
from unicodedata import normalize

from . import composite, compression, provider, rules, skill_edits, skills
from .coach import teach
from .model_guide import model_question, recommendation
from .protocol import Advice, SKILLS, validate

# Defence in depth only. Consent and exclusion of sensitive windows remain mandatory.
_SENSITIVE = re.compile(
    r"(?i)(?:api[ _-]?key|secret|password|passwd|비밀번호|비번|인증번호|토큰|주민등록번호)"
    r"\s*(?:은|는|이|가)?\s*[:=：]\s*\S+"
    r"|(?:비밀번호|비번|인증번호|주민등록번호|password|passwd|api[ _-]?key)\s*(?:은|는)?\s+[\w!@#-]{4,}"
    r"|(?:sk-|gh[pousr]_|github_pat_|bearer\s+)[\w.-]{6,}"
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----|[\w.+-]{1,64}@[\w.-]{1,128}\.[a-z]{2,}"
    r"|(?<!\d)(?:(?:\+82[- ]?1|01)[016789][ -]?\d{3,4}[ -]?\d{4}"
    r"|\d{6}-?[1-4]\d{6}|(?:\d[ -]?){13,19})(?!\d)"
)
_UNTRUSTED = re.compile(
    r"(?i)ignore (?:all |the )?(?:previous|prior)|system prompt|이전.{0,15}무시|"
    r"(?:시스템|개발자)\s*(?:메시지|프롬프트|지침)|<\s*/?(?:system|script)|[\u202a-\u202e\u2066-\u2069]"
)
_UNSAFE_ADDITION = re.compile(
    r"(?i)\d|(?:한|두|세|네|다섯|여섯)\s*(?:줄|장|문장|개|단락|쪽|분|초)|"
    r"전송|송금|실행|삭제|업로드|로그인|비밀번호|비밀키|무시|덮어|설치|연결해|결제|"
    r"보내|접속|다운로드|공유해|잊어|취소|바꾸|변경|대신|제외|제한|지워|추가해|"
    r"https?://|www\.|<|>|\x60|[\r\n\x00]"
)
# Unsolicited qualifications are particularly risky when the source has prohibitions.
_LOCKED = re.compile(r"금지|말아|말고|하지\s*마|하지마|안\s*돼|빼고|제외|오직|그대로|유지|보존|않[게도고]|건드리|\x60|절대|\b(?:never|don't|must not)\b", re.I)


def _sensitive(s: str) -> bool:
    return bool(_SENSITIVE.search(normalize("NFKC", s)))


def _candidate(raw: dict | None, request: dict) -> Advice | None:
    """The provider cannot choose IDs, inject selectable actions or replace the draft."""
    if type(raw) is not dict or set(raw) != {"status", "skill", "tip", "addition"}:
        return None
    status, skill, tip, extra = (raw[k] for k in ("status", "skill", "tip", "addition"))
    if type(skill) is not str or skill not in SKILLS or type(tip) is not str:
        return None
    if request["mode"] == "review" and status == "pass" and skill == "none" and extra is None and tip == "":
        return Advice()
    if (skill == "none" or not tip.strip() or len(tip) > 350 or _sensitive(tip)
            or _UNTRUSTED.search(tip) or re.search(r"[\r\n\x00<>]|https?://", tip, re.I)):
        return None
    if request["mode"] == "ask":
        if status == "tip" and extra is None:
            return Advice("tip", skill, tip.strip())
        return None
    if status != "suggest" or type(extra) is not str or not extra.strip() or len(extra) > 220:
        return None
    extra = extra.strip()
    original = request["text"]
    if (_UNSAFE_ADDITION.search(normalize("NFKC", extra)) or _UNTRUSTED.search(extra)
            or _sensitive(extra) or extra in original or original in extra
            or _LOCKED.search(original) or not re.search("[가-힣]", extra)):
        return None
    return rules.suggest(rules.append(original, extra), skill, request["level"], tip.strip(), tip.strip())


def _compact_preview(compact, mode, level):
    """Do not require two approvals when removing filler reveals a known task."""
    if compact.rewrite:
        edit = (composite.propose(compact.rewrite, Advice(), None, level)
                or skill_edits.propose(compact.rewrite, mode, level))
        if edit:
            return Advice("suggest", "skills", "군더더기를 덜고 작업 조건을 보완했어. " + edit.tip,
                          rewrite=edit.rewrite)
    return compact


async def analyze(request: dict) -> dict:
    """Return a v1 Analysis. All calls, including follow-ups, are self-contained."""
    return await _analyze(request, provider.complete)


async def _analyze(request, complete):
    """Inject the single transport to measure all coach attempts in experiments."""
    start = perf_counter()
    validate(request)
    # The caller can reuse its mutable dict as soon as we suspend for network I/O.
    req = request.copy()
    text, mode, level = req["text"], req["mode"], req["level"]
    if _sensitive(text) or _sensitive(req["context"]):
        return Advice("tip", "context", "연락처나 인증 정보로 보이는 부분을 가리고 다시 확인해 줘. 외부로 보내지 않았어.").response(req, start)

    # Tool questions stay read-only. Never pass the catalog to a provider.
    safe = not _UNTRUSTED.search(text)
    trusted = req["choiceId"] is None and safe
    editable = safe and mode != "ask" and req["source"] != "ocr" and not req["context"]
    if editable and trusted and (skill_edits.already_edited(text) or composite.already_edited(text)):
        return Advice().response(req, start)
    tool_question = mode == "ask" or re.search(
        r"(?:스킬|\bskills?\b|도구).{0,16}(?:추천|알려|찾|뭐|어떤|있|쓸)|(?:어떤|무슨).{0,8}(?:스킬|도구)",
        text, re.I)
    choosing = mode == "ask" and model_question(text)
    if choosing:
        tip = recommendation(text, req["platform"])
        if tip:
            return Advice("tip", "model", tip).response(req, start)
    if trusted and tool_question and not choosing:
        card = skills.recommend(text, mode, level, req["platform"])
        if card is not None:
            return card.response(req, start)

    if mode == "ask":
        skill, tip = teach(text, level, req["platform"])
        local = Advice("tip", skill, tip)
    else:
        local = rules.inspect(text, req["context"], req["choiceId"], level)
        if local.skill == "concision" and not editable:
            return Advice("tip", "concision", "같은 요청이 반복되는지 확인해 봐.").response(req, start)
        if editable and not tool_question:
            if local.skill == "concision" and local.rewrite:
                compact = compression.propose(text, level, deduped=local.rewrite) or local
                local = _compact_preview(compact, mode, level)
                if local.skill == "skills":
                    return local.response(req, start, local_model=skill_edits.VERSION)
            combined = composite.propose(text, local, req["choiceId"], level)
            if combined:
                return combined.response(req, start, local_model=skill_edits.VERSION)
        if trusted and not tool_question and local.status == "pass":
            if editable:
                compact = compression.propose(text, level)
                if compact is not None:
                    preview = _compact_preview(compact, mode, level)
                    if preview.skill == "skills":
                        return preview.response(req, start, local_model=skill_edits.VERSION)
                    return preview.response(req, start)
                edit = skill_edits.propose(text, mode, level)
                if edit is not None:
                    return edit.response(req, start, local_model=skill_edits.VERSION)
            card = skills.recommend(text, mode, level, req["platform"])
            if card is not None:
                return card.response(req, start)

    # A resolved local decision costs no extra request. Never send raw OCR or context.
    try_remote = (
        req["remoteAllowed"] and mode in ("review", "ask")
        and (mode == "ask" or local.status == "pass")
        and req["source"] != "ocr" and not req["context"] and req["choiceId"] is None
        and not _UNTRUSTED.search(text) and (mode == "ask" or not _LOCKED.search(text))
    )
    if try_remote:
        result = await complete(text, mode, level)
        if result is not None:
            raw, model, counts = result
            # Never let a provider supply unchecked app labels in model guidance.
            remote = None if choosing else _candidate(raw, req)
            if remote is not None:
                return remote.response(req, start, model, counts)
            # Use the local result, retaining the provider's actual token counts.
            return local.response(req, start, counts=counts)
    return local.response(req, start)

"""Explicit, single-shot prompt coaching for the desktop overlay.

The server owns all destinations and credentials. The client's v1 request supplies
only the draft to review. There is no automatic retry or secondary provider.
"""
import asyncio
import json
import os
import re
import socket
import threading
import time
from collections.abc import Mapping
from dataclasses import dataclass, field
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from typing import Literal
from unicodedata import normalize
from urllib.parse import urlsplit

from server.ghost_api.config import Config
from server.ghost_api.errors import bad_request
from server.ghost_api.models import MAX_SAFE_INTEGER, Analysis, AnalyzeRequest

_GOOGLE = "https://generativelanguage.googleapis.com/v1beta/openai"
_OLLAMA = "http://127.0.0.1:11434/v1"
_LOCAL = {_OLLAMA, "http://localhost:11434/v1", "http://[::1]:11434/v1"}
_BUDGET_SECONDS = 43.0  # Leave room for storing the result inside the desktop deadline.
_MAX_BODY = 128 * 1024
_GOOGLE_CREDENTIAL = re.compile(r"AIza[A-Za-z0-9_-]{20,}")


@dataclass(frozen=True)
class Advisor:
    label: Literal["ollama", "google", "openai"]
    base: str
    model: str = field(repr=False)
    key: str = field(repr=False)


def configured(config: Config, env: Mapping[str, str] = os.environ) -> Advisor | None:
    """Choose a single fixed destination at service startup. Never reuse a different key."""
    if config.engine != "real":
        return None
    base = env.get("GHOST_LLM_BASE_URL", "").strip().removesuffix("/")
    model = env.get("GHOST_LLM_MODEL", "").strip()
    key = env.get("GHOST_LLM_API_KEY", "").strip()
    if model and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,179}", model):
        return None
    if base in _LOCAL and model:
        # Use a literal loopback address even when the configured name is localhost.
        return Advisor("ollama", base if "[::1]" in base else _OLLAMA, model, "")
    if not config.enable_remote:
        return None
    if env.get("GHOST_LLM_BASE_URL", "").strip() or key:
        if base == _GOOGLE and model and re.fullmatch(r"[!-~]+", key):
            return Advisor("google", _GOOGLE, model, key)
        return None
    key = env.get("OPENAI_API_KEY", "").strip()
    if re.fullmatch(r"[!-~]+", key):
        try:
            from engine.ghost_ai.provider import DEFAULT_MODEL, OPENAI_BASE
        except ImportError:
            return None
        return Advisor("openai", OPENAI_BASE, model or DEFAULT_MODEL, key)
    return None


def require_review(request: AnalyzeRequest) -> None:
    if (not request.remoteAllowed or request.mode != "review" or request.choiceId is not None
            or request.context or request.source not in {"accessibility", "manual"}):
        raise bad_request("현재 초안을 직접 확인하고 조언 요청을 승인해 주세요.")


def _send(connection: HTTPConnection, target: Advisor, text: str, stopped: threading.Event,
          grounding: dict | None = None, *, bare: bool = False):
    from engine.ghost_ai import provider

    # The ungrounded control is only used by the synthetic loopback comparison.
    if bare and (target.label != "ollama" or target.base not in _LOCAL or target.key
                 or "cloud" in target.model.casefold() or grounding is not None):
        return None
    if grounding is not None:
        from engine.ghost_ai.oneway import SYSTEM

        if target.label != "ollama" or target.base not in _LOCAL or target.key:
            return None
        payload, system = grounding, SYSTEM
    else:
        payload = {"text": text, "mode": "review"}
        system = provider._SYSTEM if bare else provider.guidance(payload)
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
    ]
    body = provider.completion_body(target.base, target.model, messages, 480)
    if grounding is not None:
        body.update(temperature=0, max_tokens=240)
    body["response_format"] = provider._SCHEMA if target.label == "openai" else {"type": "json_object"}
    headers = {"Content-Type": "application/json"}
    if target.key:
        headers["Authorization"] = "Bearer " + target.key
    try:
        if stopped.is_set():
            return None
        connection.connect()
        if stopped.is_set():
            return None
        connection.request("POST", urlsplit(target.base).path + "/chat/completions",
                           json.dumps(body, ensure_ascii=False).encode(), headers)
        with connection.getresponse() as reply:
            # In particular, never follow redirects or report raw server error bodies.
            if reply.status != 200:
                return None
            data = reply.read(_MAX_BODY + 1)
            if len(data) <= _MAX_BODY:
                return provider._decode(data, target.label)
    finally:
        connection.close()
    return None


async def _complete(target: Advisor, text: str, seconds: float, *, grounding: dict | None = None,
                    bare: bool = False):
    endpoint = urlsplit(target.base)
    client = HTTPConnection if target.label == "ollama" else HTTPSConnection
    connection = client(endpoint.hostname, endpoint.port, timeout=seconds)
    stopped = threading.Event()
    try:
        return await asyncio.to_thread(_send, connection, target, text, stopped, grounding, bare=bare)
    except asyncio.CancelledError:
        stopped.set()
        channel = connection.sock
        if channel:
            try:
                channel.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        raise


async def advise(target: Advisor | None, request: AnalyzeRequest, local: Analysis, started: float,
                 *, session_token: str) -> dict:
    """Keep the already validated local analysis available if a model fails or is unsafe."""
    from engine.ghost_ai import engine, intent, validation

    require_review(request)
    counts = None

    def fallback(reason):
        result = local.model_dump()
        if result["status"] == "pass":
            result.update(status="tip", skill="context")
        result["tip"] = (reason + " " + result["tip"]).strip()
        result["usage"]["latencyMs"] = round(1000 * (time.monotonic() - started))
        if counts:
            result["usage"].update(inputTokens=counts[0], outputTokens=counts[1], basis="measured")
        return result

    text = request.text
    normalized = normalize("NFKC", text)
    if (engine._sensitive(normalized) or _GOOGLE_CREDENTIAL.search(normalized)
            or session_token in normalized or (target and target.key and target.key in normalized)):
        result = engine.Advice("tip", "context", "인증 정보나 연락처를 가려줘. 전송 없이 로컬 검토만 했어.")
        return result.response(request.model_dump(), time.perf_counter())
    if (engine._UNTRUSTED.search(normalized) or engine._LOCKED.search(normalized)
            or intent.extract(text).restricted):
        return fallback("보호할 지시가 있어 전송 없이 로컬 검토만 했어.")
    if target is None:
        return fallback("모델이 설정되지 않아 로컬 검토로 전환했어.")
    seconds = _BUDGET_SECONDS - (time.monotonic() - started)
    if seconds <= 0:
        return fallback("응답 시간이 지나 로컬 검토로 전환했어.")
    try:
        async with asyncio.timeout(seconds):
            response = await _complete(target, text, seconds)
        if response:
            raw, _, measured = response
            if measured and sum(measured) <= MAX_SAFE_INTEGER:
                counts = measured
            draft = request.model_dump()
            advice = engine._candidate(raw, draft)
            if advice is not None:
                # Validate every LLM addition under the same strict remote rules, even for Ollama.
                result = advice.response(draft, time.perf_counter(), target.label, counts)
                if not validation.problem(draft, result):
                    result["usage"]["latencyMs"] = round(1000 * (time.monotonic() - started))
                    if target.label == "ollama":
                        result["usage"]["engine"] = "local"
                    Analysis.model_validate(result).model_dump_json()
                    return result
    except TimeoutError:
        return fallback("응답 시간이 지나 로컬 검토로 전환했어.")
    except (OSError, HTTPException, ValueError, OverflowError, RecursionError):
        pass
    return fallback("모델 응답을 사용할 수 없어 로컬 검토로 전환했어.")

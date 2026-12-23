"""Optional native Ollama refinement on /v1/analyze. Never selects a cloud service."""
import asyncio
import hashlib
import json
import os
import time
from http.client import HTTPException
from unicodedata import normalize

from . import prompt_advisor
from .models import Analysis, AnalyzeRequest, MAX_SAFE_INTEGER

# Keep a single successful delta in RAM for an accidental repeated review.
# Never replay usage or model-owned IDs. Service handles duplicate request IDs.
_CACHE_SEC = 30.0
_TIMEOUT = 5.8


class LocalCoach:
    @classmethod
    def configured(cls, advisor, config):
        if (os.getenv("GHOST_ONEWAY") != "1" or config.engine != "real" or not advisor
                or advisor.label != "ollama" or advisor.base not in prompt_advisor._LOCAL
                or advisor.key or "cloud" in advisor.model.casefold()):
            return None
        return cls(advisor, config)

    def __init__(self, target, config):
        self.target = target
        self.config = config
        self._lock = asyncio.Lock()
        self._generation = 0
        self._last = None

    def clear(self):
        self._generation += 1
        self._last = None

    async def review(self, request: AnalyzeRequest, local: Analysis, started: float, profile):
        from engine.ghost_ai import oneway

        baseline = local.model_dump()
        draft = request.model_dump()
        text = normalize("NFKC", request.text)
        if self.config.token and self.config.token in text:
            return baseline
        payload = oneway.plan(draft, baseline, profile)
        if payload is None:
            return baseline

        key = hashlib.sha256(json.dumps(
            [request.draftId, request.revision, request.choiceId, payload],
            ensure_ascii=False, sort_keys=True, separators=(",", ":")
        ).encode()).digest()
        generation = self._generation
        deadline = started + min(_TIMEOUT, self.config.engine_timeout - .25)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return baseline
        try:
            async with asyncio.timeout(remaining), self._lock:
                entry = self._last
                if entry and entry[0] == key and time.monotonic() - entry[1] < _CACHE_SEC:
                    # Re-bind suggestionId, requestId and current revision to this request.
                    result = oneway.accept(draft, baseline, payload, entry[2], None)
                    if result:
                        result["usage"]["latencyMs"] = round((time.monotonic() - started) * 1000)
                        return result
                left = deadline - time.monotonic()
                if generation != self._generation or left <= 0:
                    return baseline
                reply = await prompt_advisor._complete(self.target, request.text, left, grounding=payload)
                if reply:
                    raw, _, counts = reply
                    if counts and sum(counts) > MAX_SAFE_INTEGER:
                        counts = None
                    if counts:
                        baseline["usage"].update(inputTokens=counts[0], outputTokens=counts[1], basis="measured")
                    result = oneway.accept(draft, baseline, payload, raw, counts)
                    if result and generation == self._generation:
                        result["usage"]["latencyMs"] = round((time.monotonic() - started) * 1000)
                        Analysis.model_validate(result).model_dump_json()
                        self._last = (key, time.monotonic(), raw)
                        return result
        except (OSError, HTTPException, ValueError, RecursionError, OverflowError):
            # TimeoutError is an OSError. Task cancellation must reach the transport.
            pass
        baseline["usage"]["latencyMs"] = round((time.monotonic() - started) * 1000)
        return baseline

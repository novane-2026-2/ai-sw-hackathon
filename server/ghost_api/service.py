"""요청 중복 방지, 짧은 메모리 캐시, 취소, 저장을 조율한다. 이벤트 루프 한 곳에서만 상태를 바꾼다."""

import asyncio
import hashlib
import json
import logging
import shutil
import sqlite3
import tempfile
import time
from collections import OrderedDict
from collections.abc import Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from server.ghost_api import prompt_advisor
from server.ghost_api.local_coach import LocalCoach
from server.ghost_api.config import Config
from server.ghost_api.engine_runner import Analyze, EngineRunner, load_engine
from server.ghost_api.errors import ApiError, bad_request, unavailable
from server.ghost_api.models import Analysis, AnalyzeRequest, GhostEvent, Stats
from server.ghost_api.store import IdReused, Store

log = logging.getLogger("ghost_api")

CACHE_SECONDS = 600
CACHE_ENTRIES = 256

REUSED = "이미 사용한 requestId입니다. 새 requestId로 다시 요청해 주세요."


def _remote_target(config: Config) -> str | None:
    """Return only a public label. Never pass the provider URL, model or key to the UI."""
    if not config.enable_remote or config.engine != "real":
        return None
    try:
        from engine.ghost_ai.provider import OPENAI_BASE, configuration

        settings = configuration()
        # Other providers require the stricter, explicit /advise workflow.
        if settings and settings[0] == OPENAI_BASE:
            return "openai"
    except (ImportError, ValueError):
        pass
    return None


class _Entry:
    def __init__(self, fingerprint: bytes, remote: bool):
        self.fingerprint = fingerprint
        self.remote = remote
        self.waiters = 0
        self.forget = False  # 처리 도중 기록 삭제가 요청됨
        self.finished_at: float | None = None
        self.result: Analysis | None = None
        self.task: asyncio.Task[Analysis] | None = None


class Service:
    def __init__(self, config: Config, engine: Analyze | None = None):
        self.config = config
        self.remote_target = _remote_target(config)
        self.advisor = prompt_advisor.configured(config)
        self.oneway = LocalCoach.configured(self.advisor, config)
        self._temp_dir: Path | None = None
        data_dir = config.data_dir
        if data_dir is None:
            data_dir = self._temp_dir = Path(tempfile.mkdtemp(prefix="ghost-mock-"))
        try:
            data_dir.mkdir(parents=True, exist_ok=True)
            self._store = Store(data_dir / "ghost.sqlite3")
        except BaseException:
            self._remove_temp_dir()
            raise
        self._db = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ghost-db")
        self._personalized = engine is None and config.engine == "real"
        analyze = engine or load_engine(config.engine, personalized=self._personalized)
        self._engine = EngineRunner(analyze, config.engine_timeout)
        self._entries: OrderedDict[str, _Entry] = OrderedDict()

    # --- 공개 동작 ---

    def health(self) -> None:
        self._engine.require()

    async def analyze(self, request: AnalyzeRequest, disconnected: Callable[[], Awaitable[None]],
                      *, advise: bool = False) -> Analysis:
        if advise:
            prompt_advisor.require_review(request)
        self._engine.require()
        entry = await self._entry_for(request, advise=advise)
        entry.waiters += 1
        gone = asyncio.create_task(disconnected())
        try:
            await asyncio.wait({entry.task, gone}, return_when=asyncio.FIRST_COMPLETED)
            if entry.task.done():
                if entry.task.cancelled():
                    raise unavailable("분석이 취소되었습니다.")
                return entry.task.result()
            raise unavailable("분석이 취소되었습니다.")  # 연결이 끊겨 받을 사람이 없다
        finally:
            gone.cancel()
            entry.waiters -= 1
            if entry.waiters == 0 and not entry.task.done():
                entry.task.cancel()

    async def add_event(self, event: GhostEvent) -> None:
        try:
            await self._in_db(self._store.add_event, event)
        except IdReused:
            raise bad_request("이미 다른 내용으로 사용한 eventId입니다.") from None

    async def stats(self) -> Stats:
        return await self._in_db(self._store.stats)

    async def stats_with_profile(self) -> tuple[Stats, str]:
        # 한 번의 DB 작업에서 두 값을 읽어 기록 삭제와 엇갈리지 않도록 한다.
        def snapshot():
            stats = self._store.stats()
            rows = self._store.profile() if self._engine.available else {}
            fields = ("progress", "recentMisses", "accepted", "dismissed")
            compact = {skill: [row[key] for key in fields] for skill, row in rows.items()}
            return stats, json.dumps(compact, separators=(",", ":"), sort_keys=True, ensure_ascii=True)

        return await self._in_db(snapshot)

    async def clear(self) -> None:
        if self.oneway is not None:
            self.oneway.clear()
        # 삭제 전에 끝난 결과는 캐시에서 비우고, 처리 중인 결과는 끝나도 남기지 않는다.
        known = list(self._entries)
        await self._in_db(self._store.clear)
        for request_id in known:
            entry = self._entries.get(request_id)
            if entry is None:
                continue
            if entry.finished_at is None:
                entry.forget = True
            else:
                del self._entries[request_id]

    async def close(self) -> None:
        tasks = [entry.task for entry in self._entries.values() if entry.task and not entry.task.done()]
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.wait(tasks, timeout=2)
        self._engine.close()
        await asyncio.get_running_loop().run_in_executor(self._db, self._store.close)
        self._db.shutdown()
        self._remove_temp_dir()

    # --- 내부 ---

    async def _entry_for(self, request: AnalyzeRequest, *, advise: bool) -> _Entry:
        """같은 requestId의 처리 중·완료 항목에 합류하거나 새 처리를 시작한다."""
        request_id = request.requestId
        route = b"advise:" if advise else b"analyze:"
        fingerprint = hashlib.sha256(route + request.model_dump_json().encode()).digest()
        while True:
            self._purge()
            entry = self._entries.get(request_id)
            if entry is None:
                return self._start(request, fingerprint, reclaim=False, advise=advise)
            if entry.fingerprint != fingerprint:
                raise bad_request("같은 requestId를 다른 내용으로 사용할 수 없습니다.")
            if entry.result is not None:
                return entry
            if entry.finished_at is None:
                if not entry.task.cancelling():
                    return entry
                await asyncio.wait({entry.task})  # 취소가 끝난 뒤 다시 판단한다
                continue
            # 실패했거나 취소된 요청. 원격 호출은 이미 과금되었을 수 있어 다시 실행하지 않는다.
            if entry.remote:
                raise bad_request(REUSED)
            return self._start(request, fingerprint, reclaim=True, advise=advise)

    def _start(self, request: AnalyzeRequest, fingerprint: bytes, reclaim: bool, *, advise: bool) -> _Entry:
        entry = _Entry(fingerprint, request.remoteAllowed)
        self._entries[request.requestId] = entry
        self._entries.move_to_end(request.requestId)
        entry.task = asyncio.create_task(self._process(request, reclaim, advise=advise))

        def finished(task: asyncio.Task[Analysis]) -> None:
            entry.finished_at = time.monotonic()
            if not task.cancelled() and task.exception() is None:
                entry.result = task.result()
            if entry.forget:
                self._entries.pop(request.requestId, None)

        entry.task.add_done_callback(finished)
        return entry

    async def _process(self, request: AnalyzeRequest, reclaim: bool, *, advise: bool) -> Analysis:
        started = time.monotonic()
        try:
            await self._in_db(self._store.claim, request, reclaim)
        except IdReused:
            # 재시작, 캐시 만료, 기록 삭제로 이전 결과를 돌려줄 수 없다.
            raise bad_request(REUSED) from None
        except asyncio.CancelledError:
            self._abandon(request.requestId, "cancelled")
            raise
        try:
            # Fingerprinting and retry rules above deliberately use the original consent.
            # A missing capability or an ineligible source can only fall back to local.
            effective = request
            if advise or request.remoteAllowed and not (
                self.remote_target and request.mode in ("review", "ask")
                and request.source != "ocr" and not request.context and request.choiceId is None
            ):
                effective = request.model_copy(update={"remoteAllowed": False})
            profile = await self._in_db(self._store.profile) if self._personalized else None
            analysis = self._check(effective, await self._engine.run(effective.model_dump(), profile))
            if advise and self.config.engine == "real":
                result = await prompt_advisor.advise(
                    self.advisor, request, analysis, started, session_token=self.config.token,
                )
                analysis = self._check(request, result)
            elif self.oneway is not None and request.mode == "review" and not request.remoteAllowed:
                result = await self.oneway.review(request, analysis, started, profile)
                analysis = self._check(request, result)
        except asyncio.CancelledError:
            self._abandon(request.requestId, "cancelled")
            raise
        except BaseException:
            self._abandon(request.requestId, "failed")
            raise
        try:
            await self._in_db(self._store.finish, analysis, round((time.monotonic() - started) * 1000))
        except ApiError:
            pass  # 결과는 유효하다. 집계 실패는 _in_db가 기록했다.
        if analysis.usage.engine == "remote":
            analysis = analysis.model_copy(update={"usage": analysis.usage.model_copy(update={"model": "remote"})})
        return analysis

    def _abandon(self, request_id: str, state: str) -> None:
        # DB 실행기는 순서를 지키므로 기다리지 않아도 claim 뒤에 실행된다.
        try:
            future = self._db.submit(self._store.abandon, request_id, state)
        except RuntimeError:
            return  # 종료 중
        future.add_done_callback(
            lambda done: done.exception() and log.error("database write failed: %s", type(done.exception()).__name__)
        )

    def _check(self, request: AnalyzeRequest, raw: Any) -> Analysis:
        invalid = ApiError("INTERNAL", "AI 엔진의 응답이 규격과 맞지 않습니다.")
        try:
            analysis = Analysis.model_validate(raw)
            analysis.model_dump_json()  # UTF-8로 보낼 수 없는 문자열을 걸러낸다
        except ValidationError as error:
            # 값은 남기지 않고 필드 이름만 남긴다. 키 이름도 엔진 출력이므로 최상위 규격 필드만 쓴다.
            fields = {str(item["loc"][0]) for item in error.errors() if item["loc"]} & set(Analysis.model_fields)
            log.error("engine response rejected: %s", ", ".join(sorted(fields)) or "structure")
            raise invalid from None
        except ValueError:
            log.error("engine response rejected: encoding")
            raise invalid from None
        same = (analysis.requestId, analysis.draftId, analysis.revision) == (
            request.requestId, request.draftId, request.revision,
        )
        allowed = {"mock"} if self.config.engine == "mock" else {"local", "remote"} if request.remoteAllowed else {"local"}
        if not same or analysis.usage.engine not in allowed:
            log.error("engine response rejected: %s", "usage.engine" if same else "ids")
            raise invalid
        return analysis

    def _purge(self) -> None:
        """끝난 항목만 오래된 순으로 비운다. 비운 뒤의 재사용은 DB 기록으로 거절한다."""
        limit = time.monotonic() - CACHE_SECONDS
        finished = [(key, entry) for key, entry in self._entries.items() if entry.finished_at is not None]
        excess = len(finished) - CACHE_ENTRIES
        for index, (key, entry) in enumerate(finished):
            if index < excess or entry.finished_at < limit:
                del self._entries[key]

    async def _in_db(self, function: Callable[..., Any], *args: Any) -> Any:
        try:
            return await asyncio.get_running_loop().run_in_executor(self._db, function, *args)
        except (sqlite3.Error, OSError) as error:
            log.error("database operation failed: %s", type(error).__name__)
            raise unavailable("로컬 기록 저장소를 사용할 수 없습니다.") from None

    def _remove_temp_dir(self) -> None:
        if self._temp_dir is not None:
            shutil.rmtree(self._temp_dir, ignore_errors=True)

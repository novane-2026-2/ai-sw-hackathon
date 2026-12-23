"""AI 함수를 같은 프로세스의 별도 스레드·이벤트 루프에서 await 한다.

엔진이 실수로 이벤트 루프를 막아도 API의 제한 시간과 다른 경로가 계속 동작하게 하기 위해서다.
"""

import asyncio
import inspect
import logging
import threading
from collections.abc import Awaitable, Callable

from server.ghost_api.errors import ApiError, unavailable

log = logging.getLogger("ghost_api")
Analyze = Callable[[dict], Awaitable[dict]]
Engine = Callable[..., Awaitable[dict]]


def load_engine(kind: str, *, personalized: bool = False) -> Engine | None:
    """불러오지 못하면 None. 테스트 대역으로 몰래 바꾸지 않는다."""
    if kind == "mock":
        from server.ghost_api.mock_engine import analyze as mock_analyze

        return mock_analyze
    try:
        from engine.ghost_ai.engine import analyze
        if personalized:
            from engine.ghost_ai.personalization import analyze_personalized as analyze
    except Exception as error:
        missing = f" ({error.name})" if isinstance(error, ModuleNotFoundError) else ""
        log.error("engine import failed: %s%s", type(error).__name__, missing)
        return None
    if not inspect.iscoroutinefunction(analyze):
        log.error("engine import failed: analyze is not an async function")
        return None
    return analyze


class EngineRunner:
    def __init__(self, analyze: Engine | None, timeout: float):
        self._analyze = analyze
        self._timeout = timeout
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(target=self._loop.run_forever, name="ghost-engine", daemon=True)
        self._thread.start()

    @property
    def available(self) -> bool:
        return self._analyze is not None

    def require(self) -> None:
        if self._analyze is None:
            raise unavailable("AI 엔진을 불러오지 못했습니다. 설치 상태를 확인해 주세요.")

    async def run(self, request: dict, profile: dict | None = None) -> dict:
        self.require()

        async def call():
            if profile is not None:
                return await self._analyze(request, profile)
            return await self._analyze(request)

        future = asyncio.wrap_future(asyncio.run_coroutine_threadsafe(call(), self._loop))
        try:
            done, _ = await asyncio.wait({future}, timeout=self._timeout)
        except asyncio.CancelledError:
            future.cancel()
            raise
        if not done:
            future.cancel()  # 늦게 끝난 결과는 버린다
            raise ApiError("TIMEOUT", "분석 시간이 초과되었습니다.", retryable=True)
        try:
            return future.result()
        except (Exception, asyncio.CancelledError) as error:
            log.error("engine call failed: %s", type(error).__name__)
            if isinstance(error, TimeoutError):
                raise ApiError("TIMEOUT", "분석 시간이 초과되었습니다.", retryable=True) from None
            if isinstance(error, OSError):
                raise unavailable("AI 엔진이 필요한 연결을 사용할 수 없습니다.") from None
            raise ApiError("INTERNAL", "분석 중 오류가 발생했습니다.", retryable=True) from None

    def close(self) -> None:
        def stop() -> None:
            for task in asyncio.all_tasks(self._loop):
                task.cancel()
            self._loop.call_soon(self._loop.stop)

        self._loop.call_soon_threadsafe(stop)
        self._thread.join(timeout=1)
        if not self._thread.is_alive():
            self._loop.close()

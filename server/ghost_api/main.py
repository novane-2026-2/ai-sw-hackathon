import asyncio
import hmac
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any, TypeVar

from fastapi import FastAPI, Request
from pydantic import BaseModel, ValidationError
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from server.ghost_api import VERSION
from server.ghost_api.config import Config, load_config
from server.ghost_api.engine_runner import Analyze
from server.ghost_api.errors import ApiError, bad_request
from server.ghost_api.models import AnalyzeRequest, GhostEvent, Health, Ok
from server.ghost_api.service import Service

log = logging.getLogger("ghost_api")

# 16,000 + 2,000자를 모두 \uXXXX 서러게이트 쌍(12바이트)으로 보내도 들어가는 크기
MAX_BODY = 256 * 1024
LOOPBACK = {"127.0.0.1", "::1"}
M = TypeVar("M", bound=BaseModel)


def reply(model: BaseModel, status: int = 200) -> Response:
    return Response(
        model.model_dump_json(), status, media_type="application/json", headers={"Cache-Control": "no-store"}
    )


def fail(error: ApiError) -> Response:
    response = reply(error.failure, error.status)
    if error.status in (400, 401):
        response.headers["Connection"] = "close"  # 읽지 않은 본문이 남아 있을 수 있다
    return response


class Guard:
    """모든 경로에 앞서 호출자를 확인하고, 예외 원문이 응답이나 로그로 나가지 않게 막는다."""

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def tracked(message: Message) -> None:
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            self._authorize(scope)
            await self.app(scope, receive, tracked)
        except ApiError as error:
            await fail(error)(scope, receive, send)
        except ClientDisconnect:
            pass
        except Exception as error:
            log.error("unhandled error: %s", type(error).__name__)
            if not started:
                await fail(ApiError("INTERNAL", "서버 오류가 발생했습니다.", retryable=True))(scope, receive, send)

    @staticmethod
    def _authorize(scope: Scope) -> None:
        denied = ApiError("UNAUTHORIZED", "인증되지 않은 요청입니다.")
        headers: dict[bytes, list[bytes]] = {}
        for name, value in scope["headers"]:
            headers.setdefault(name.lower(), []).append(value)
        client = scope.get("client")
        if client is None or client[0] not in LOOPBACK or b"origin" in headers:
            raise denied
        # DNS rebinding 방지: 로컬 주소로 부른 요청만 받는다
        host = headers.get(b"host", [b""])[0].rsplit(b":", 1)[0]
        if host not in (b"127.0.0.1", b"localhost"):
            raise denied
        given = headers.get(b"authorization", [])
        expected = f"Bearer {scope['app'].state.service.config.token}".encode()
        if len(given) != 1 or not hmac.compare_digest(given[0], expected):
            raise denied


async def read(request: Request, model: type[M]) -> M:
    kind, _, parameters = request.headers.get("content-type", "").lower().partition(";")
    if kind.strip() != "application/json" or parameters.replace(" ", "").strip('"') not in ("", "charset=utf-8"):
        raise bad_request("Content-Type은 application/json이어야 합니다.")
    too_large = bad_request("요청 본문이 너무 큽니다.")
    length = request.headers.get("content-length", "")
    if length.isdecimal() and int(length) > MAX_BODY:
        raise too_large
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY:
            raise too_large
    try:
        return model.model_validate_json(bytes(body))
    except ValidationError:
        raise bad_request() from None


def create_app(config: Config | None = None, engine: Analyze | None = None) -> FastAPI:
    """config가 없으면 시작할 때 환경변수에서 읽는다. engine은 테스트에서만 넘긴다."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        service = app.state.service = Service(config or load_config(), engine)
        try:
            yield
        finally:
            await service.close()

    app = FastAPI(
        title="GHOST API", version=VERSION, lifespan=lifespan,
        docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False,
    )
    app.add_middleware(Guard)

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, __: Any) -> Response:
        return fail(bad_request("지원하지 않는 경로나 메서드입니다."))

    @app.get("/v1/health")
    async def health() -> Response:
        app.state.service.health()
        result = reply(Health(ok=True, version=VERSION))
        if app.state.service.remote_target:
            result.headers["X-Ghost-Remote"] = app.state.service.remote_target
        if app.state.service.advisor is not None:
            result.headers["X-Ghost-Advisor"] = app.state.service.advisor.label
        if app.state.service.oneway is not None:
            result.headers["X-Ghost-Oneway"] = "1"
        return result

    async def review(request: Request, *, advise: bool) -> Response:
        payload = await read(request, AnalyzeRequest)

        async def disconnected() -> None:
            while (await request.receive())["type"] != "http.disconnect":
                pass

        return reply(await app.state.service.analyze(payload, disconnected, advise=advise))

    @app.post("/v1/analyze")
    async def analyze(request: Request) -> Response:
        return await review(request, advise=False)

    @app.post("/v1/advise")
    async def advise(request: Request) -> Response:
        return await review(request, advise=True)

    @app.post("/v1/events")
    async def events(request: Request) -> Response:
        await app.state.service.add_event(await read(request, GhostEvent))
        return reply(Ok(ok=True))

    @app.get("/v1/stats")
    async def stats() -> Response:
        counters, profile = await app.state.service.stats_with_profile()
        response = reply(counters)
        response.headers["X-Ghost-Profile"] = profile
        return response

    @app.delete("/v1/history")
    async def clear_history() -> Response:
        # 연결이 끊겨도 삭제는 끝까지 진행한다
        await asyncio.shield(app.state.service.clear())
        return reply(Ok(ok=True))

    return app


app = create_app()

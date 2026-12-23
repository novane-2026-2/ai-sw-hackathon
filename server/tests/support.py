import asyncio
import http.client
import json
import logging
import tempfile
import threading
import unittest
from pathlib import Path

from server.ghost_api.config import Config
from server.ghost_api.models import Analysis, AnalyzeRequest, GhostEvent

TOKEN = "ab" * 32
REQUEST = {
    "requestId": "req-1", "draftId": "draft-1", "revision": 1, "platform": "chatgpt",
    "source": "accessibility", "text": "이 PPT 좀 줄여줘.", "context": "", "mode": "review",
    "choiceId": None, "level": 1, "remoteAllowed": False,
}


def answer(request: dict, **changes) -> dict:
    usage = {
        "engine": "local", "model": "rules", "inputTokens": None, "outputTokens": None, "basis": "none", "latencyMs": 1,
    } | changes.pop("usage", {})
    return {
        "draftId": request["draftId"], "revision": request["revision"], "requestId": request["requestId"],
        "status": "pass", "question": None, "choices": [], "suggestionId": None, "rewrite": None, "tip": "",
        "skill": "none", "usage": usage, **changes,
    }


def request(**changes) -> AnalyzeRequest:
    return AnalyzeRequest.model_validate({**REQUEST, **changes})


def analysis(source: AnalyzeRequest, **changes) -> Analysis:
    return Analysis.model_validate(answer(source.model_dump(), **changes))


def event(event_id: str, kind: str, draft: str = "draft-1", revision: int = 1) -> GhostEvent:
    return GhostEvent(eventId=event_id, kind=kind, draftId=draft, revision=revision, skill="preserve")


class TempDirCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        logging.getLogger("ghost_api").setLevel(logging.CRITICAL)
        self.addCleanup(logging.getLogger("ghost_api").setLevel, logging.NOTSET)


class ServerCase(TempDirCase):
    """실제 uvicorn 서버를 빈 포트에 띄워 HTTP로 검증한다."""

    def serve(self, engine, *, timeout: float = 8.0, kind: str = "real") -> None:
        # Database, contract and experiment tests can run without the HTTP stack.
        import uvicorn
        from server.ghost_api.main import create_app

        config = Config(TOKEN, 0, kind, self.folder if kind == "real" else None, timeout)
        self.app = create_app(config, engine)
        server = uvicorn.Server(
            uvicorn.Config(self.app, host="127.0.0.1", port=0, access_log=False, log_level="critical", proxy_headers=False)
        )
        thread = threading.Thread(target=server.run)
        thread.start()

        def stop():
            server.should_exit = True
            thread.join(10)

        self.addCleanup(stop)
        while not server.started:
            self.assertTrue(thread.is_alive(), "server failed to start")
            thread.join(0.01)
        self.port = server.servers[0].sockets[0].getsockname()[1]

    def connect(self) -> http.client.HTTPConnection:
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        self.addCleanup(connection.close)
        return connection

    def call(self, method, path, body=None, headers=None, raw=None):
        connection = self.connect()
        sent = {"Authorization": f"Bearer {TOKEN}"}
        if body is not None or raw is not None:
            sent["Content-Type"] = "application/json"
        sent |= headers or {}
        data = raw if raw is not None else None if body is None else json.dumps(body, ensure_ascii=False).encode()
        connection.request(method, path, data, {k: v for k, v in sent.items() if v is not None})
        response = connection.getresponse()
        self.assertEqual(response.headers["Content-Type"], "application/json")
        return response.status, json.loads(response.read())

    def analyze(self, **changes):
        return self.call("POST", "/v1/analyze", {**REQUEST, **changes})

    def stats(self):
        return self.call("GET", "/v1/stats")[1]

    def assertFails(self, result, status, code):
        self.assertEqual((result[0], result[1].get("code")), (status, code))
        self.assertEqual(set(result[1]), {"code", "message", "retryable"})


class Gate:
    """테스트가 열어 줄 때까지 기다리는 엔진."""

    def __init__(self, **changes):
        self.started, self.release, self.cancelled = threading.Event(), threading.Event(), threading.Event()
        self.calls, self.changes = 0, changes

    async def __call__(self, request: dict) -> dict:
        self.calls += 1
        self.started.set()
        try:
            while not self.release.is_set():
                await asyncio.sleep(0.005)
        except asyncio.CancelledError:
            self.cancelled.set()
            raise
        return answer(request, **self.changes)

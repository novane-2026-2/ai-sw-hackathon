"""실제 HTTP로 계약을 점검한다.

python -m server.smoke         mock 엔진
python -m server.smoke --real  실제 엔진(원격 호출 없음)

두 경우 모두 임시 폴더, 임의 토큰, 빈 포트를 쓰며 사용자의 DB를 열지 않는다.
"""

import argparse
import http.client
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

from server.ghost_api.models import Analysis, Failure, Stats

ROOT = Path(__file__).resolve().parents[1]
BLOCKED = "SMOKE_NETWORK_BLOCKED"
PPT = {
    "requestId": "req-1", "draftId": "draft-1", "revision": 1, "platform": "chatgpt",
    "source": "accessibility", "text": "이 PPT 좀 줄여줘.", "context": "", "mode": "review",
    "choiceId": None, "level": 1, "remoteAllowed": False,
}
CLEAR_TEXT = "대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘."


class SmokeError(Exception):
    pass


def isolated_env() -> dict[str, str]:
    """사용자의 GHOST 설정과 프록시를 뺀 환경. 로컬 프록시를 거친 외부 연결도 차단 표시에 걸리게 한다."""
    env = {
        key: value for key, value in os.environ.items()
        if not key.upper().startswith("GHOST_") and not key.upper().endswith("_PROXY")
    }
    return env | {name: "http://blocked.invalid:9" for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY")}


def guarded_server() -> int:
    """서버 자식 프로세스: 로컬 밖으로 나가는 연결을 막고 표시를 남긴다."""

    def hook(event: str, args: tuple) -> None:
        if event == "socket.connect":
            address = args[1]
            local = not isinstance(address, tuple) or address[0] in ("127.0.0.1", "::1")
        elif event == "socket.getaddrinfo":
            local = args[0] in (None, "", "127.0.0.1", "::1", "localhost", b"127.0.0.1", b"localhost")
        else:
            return
        if not local:
            os.write(2, f"{BLOCKED}\n".encode())
            raise ConnectionRefusedError("network is disabled during smoke")

    sys.addaudithook(hook)
    from server.ghost_api.__main__ import main as serve

    return serve()


class Client:
    def __init__(self, port: int, token: str):
        self.port, self.token = port, token

    def call(self, method: str, path: str, body: dict | None = None, token: str | None = None) -> tuple[int, dict]:
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            headers = {"Authorization": f"Bearer {self.token if token is None else token}"}
            data = None
            if body is not None:
                data = json.dumps(body, ensure_ascii=False).encode()
                headers["Content-Type"] = "application/json"
            connection.request(method, path, data, headers)
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        finally:
            connection.close()


def check(condition: bool, name: str) -> None:
    if not condition:
        raise SmokeError(name)
    print(f"  통과  {name}")


def scenario(client: Client, engine: str) -> None:
    def analyze(**changes) -> Analysis:
        status, body = client.call("POST", "/v1/analyze", {**PPT, **changes})
        if status != 200:
            raise SmokeError(f"분석 요청이 {status} {body.get('code')}로 실패")
        return Analysis.model_validate(body)

    def event(kind: str, draft: str, revision: int, skill: str = "preserve", event_id: str | None = None) -> None:
        body = {"eventId": event_id or uuid.uuid4().hex, "draftId": draft, "revision": revision, "kind": kind, "skill": skill}
        if client.call("POST", "/v1/events", body) != (200, {"ok": True}):
            raise SmokeError(f"{kind} 이벤트 기록 실패")

    def stats() -> Stats:
        return Stats.model_validate(client.call("GET", "/v1/stats")[1])

    status, body = client.call("GET", "/v1/stats", token="0" * 64)
    check(status == 401 and Failure.model_validate(body).code == "UNAUTHORIZED", "잘못된 토큰은 401")
    empty = stats()
    check(empty.level == 1 and sum(empty.model_dump().values()) == 1, "통계 초기값")

    first = analyze()
    check(
        first.status == "clarify" and first.question == "PPT에서 뭘 줄일까?"
        and [(c.id, c.label) for c in first.choices]
        == [("slides", "슬라이드 수"), ("body", "장당 글자 수"), ("time", "발표 시간")],
        "PPT 요청에 선택형 질문",
    )
    check(analyze() == first and stats().analyzed == 1, "같은 requestId 재시도는 한 번만 집계")
    status, body = client.call("POST", "/v1/analyze", {**PPT, "text": "다른 내용"})
    check(status == 400 and body["code"] == "BAD_REQUEST", "requestId를 다른 내용으로 재사용하면 400")

    second = analyze(requestId="req-2", choiceId="body")
    check(second.status == "suggest" and second.skill == "preserve" and bool(second.rewrite), "선택 후 개선문 제안")
    check(analyze(requestId="req-3", draftId="draft-2", text=CLEAR_TEXT, mode="auto").status == "pass", "명확한 요청은 pass")
    tip = analyze(requestId="req-4", draftId="draft-3", source="manual", text="MCP는 언제 쓰면 좋아?", mode="ask")
    check(tip.status == "tip" and bool(tip.tip.strip()), "MCP 질문에 활용 팁")
    check(
        {first.usage.engine, second.usage.engine, tip.usage.engine} == {engine}, f"usage.engine은 {engine}"
    )

    event("applied", "draft-1", 1, event_id="event-1")
    event("applied", "draft-1", 1, event_id="event-1")
    analyze(requestId="req-5", draftId="draft-4")
    analyze(requestId="req-6", draftId="draft-4", revision=2, text=CLEAR_TEXT, mode="auto")
    event("independent", "draft-4", 2)
    now = stats()
    check((now.analyzed, now.applied, now.independent) == (6, 1, 1), "이벤트 중복 제거와 독립 작성 집계")
    check(client.call("DELETE", "/v1/history") == (200, {"ok": True}) and stats() == empty, "기록 전체 삭제")


def run(real: bool) -> None:
    with tempfile.TemporaryDirectory(prefix="ghost-smoke-", ignore_cleanup_errors=True) as folder:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        token = secrets.token_hex(32)
        env = isolated_env() | {
            "GHOST_API_TOKEN": token, "GHOST_PORT": str(port), "GHOST_DATA_DIR": folder,
            "GHOST_ENGINE": "" if real else "mock", "PYTHONIOENCODING": "utf-8",
        }
        errors_path = Path(folder) / "stderr.txt"
        with errors_path.open("wb") as errors:
            process = subprocess.Popen(
                [sys.executable, "-m", "server.smoke", "--guarded-server"], cwd=ROOT, env=env, stderr=errors,
            )
            try:
                client = Client(port, token)
                wait_ready(client, process)
                scenario(client, "local" if real else "mock")
            finally:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
                log = errors_path.read_text("utf-8", errors="replace")
        check(BLOCKED not in log, "외부 네트워크 연결 시도 0건")
        check(token not in log and PPT["text"] not in log and CLEAR_TEXT not in log, "로그에 토큰과 원문 없음")


def wait_ready(client: Client, process: subprocess.Popen) -> None:
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise SmokeError(f"서버가 시작 중 종료됨(코드 {process.returncode})")
        try:
            status, body = client.call("GET", "/v1/health")
        except OSError:
            time.sleep(0.1)
            continue
        if status != 200:
            raise SmokeError(f"health {status} {body.get('code')}: {body.get('message')}")
        check(body == {"ok": True, "version": "1.0.0"}, "인증된 health와 버전")
        return
    raise SmokeError("서버가 15초 안에 준비되지 않음")


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="replace")  # 한국어를 표시할 수 없는 콘솔에서도 멈추지 않게 한다
    parser = argparse.ArgumentParser(prog="python -m server.smoke")
    parser.add_argument("--real", action="store_true", help="mock 대신 실제 엔진을 사용")
    parser.add_argument("--guarded-server", action="store_true", help=argparse.SUPPRESS)
    options = parser.parse_args()
    if options.guarded_server:
        return guarded_server()
    print(f"smoke: {'실제 엔진' if options.real else 'mock 엔진'}")
    try:
        run(options.real)
    except SmokeError as error:
        print(f"  실패  {error}")
        return 1
    print("모두 통과")
    return 0


if __name__ == "__main__":
    sys.exit(main())

import json
import logging
import os
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from server.ghost_api import service
from server.ghost_api.main import MAX_BODY
from server.tests.support import REQUEST, TOKEN, Gate, ServerCase, answer

SECRET = "비밀원문-7731"


async def passes(request):
    return answer(request)


class AccessTest(ServerCase):
    def setUp(self):
        super().setUp()
        self.serve(passes)

    def test_authentication_is_required_everywhere(self):
        for method, path in (
            ("GET", "/v1/health"), ("POST", "/v1/analyze"), ("POST", "/v1/events"), ("GET", "/v1/stats"),
            ("DELETE", "/v1/history"), ("GET", "/docs"), ("GET", "/openapi.json"), ("POST", "/v1/advise"),
        ):
            for header in (None, "Bearer " + "0" * 64, TOKEN, f"bearer{TOKEN}"):
                with self.subTest(path=path, header=header):
                    self.assertFails(self.call(method, path, headers={"Authorization": header}), 401, "UNAUTHORIZED")

    def test_progress_header_is_private_and_does_not_change_v1_stats(self):
        event = {"eventId": "synthetic-event", "draftId": "synthetic-draft", "revision": 1,
                 "kind": "copied", "skill": "format"}
        self.assertEqual(self.call("POST", "/v1/events", event)[0], 200)

        def get_stats(authorized):
            client = self.connect()
            headers = {"Authorization": f"Bearer {TOKEN}"} if authorized else {}
            client.request("GET", "/v1/stats", headers=headers)
            response = client.getresponse()
            return response.status, response.headers, json.loads(response.read())

        status, headers, _ = get_stats(False)
        self.assertEqual(status, 401)
        self.assertNotIn("X-Ghost-Profile", headers)
        status, headers, stats = get_stats(True)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(headers["X-Ghost-Profile"], '{"format":[0,0,1,0]}')
        self.assertEqual(stats["copied"], 1)
        self.assertNotIn("profile", stats)
        self.assertEqual(self.call("DELETE", "/v1/history")[0], 200)
        self.assertEqual(get_stats(True)[1]["X-Ghost-Profile"], "{}")

    def test_browser_and_rebound_hosts_are_rejected(self):
        for headers in ({"Origin": "http://127.0.0.1:5173"}, {"Origin": "null"}, {"Host": "evil.example"}):
            self.assertFails(self.call("GET", "/v1/stats", headers=headers), 401, "UNAUTHORIZED")

    def test_docs_and_unknown_routes_are_closed(self):
        for method, path in (("GET", "/docs"), ("GET", "/openapi.json"), ("GET", "/v1/analyze"), ("GET", "/v1/stats/")):
            self.assertFails(self.call(method, path), 400, "BAD_REQUEST")

    def test_invalid_bodies_do_not_echo_input(self):
        text = json.dumps({**REQUEST, "text": SECRET, SECRET: 1})
        cases = [text.encode(), text.encode()[:-5], b"", b"[]", b"\xff\xfe", text.replace(SECRET, "\\ud800").encode()]
        for raw in cases:
            result = self.call("POST", "/v1/analyze", raw=raw)
            self.assertFails(result, 400, "BAD_REQUEST")
            self.assertNotIn(SECRET, json.dumps(result[1], ensure_ascii=False))
        lone = json.dumps({**REQUEST, "text": "a\ud800"}).encode()
        self.assertFails(self.call("POST", "/v1/analyze", raw=lone), 400, "BAD_REQUEST")
        wrong = self.call("POST", "/v1/analyze", REQUEST, {"Content-Type": "text/plain"})
        self.assertFails(wrong, 400, "BAD_REQUEST")

    def test_body_limit(self):
        connection = self.connect()
        connection.putrequest("POST", "/v1/analyze")
        for name, value in (
            ("Authorization", f"Bearer {TOKEN}"), ("Content-Type", "application/json"), ("Content-Length", str(MAX_BODY + 1)),
        ):
            connection.putheader(name, value)
        connection.endheaders()
        self.assertEqual(connection.getresponse().status, 400)

        chunks = (b"x" * 65536 for _ in range(MAX_BODY // 65536 + 1))
        connection = self.connect()
        connection.request(
            "POST", "/v1/analyze", chunks,
            {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
            encode_chunked=True,
        )
        self.assertEqual(connection.getresponse().status, 400)

        largest = json.dumps({**REQUEST, "text": "😀" * 16000, "context": "😀" * 2000}).encode()
        self.assertEqual(self.call("POST", "/v1/analyze", raw=largest)[0], 200)

    def test_remote_rules(self):
        self.assertFails(self.analyze(mode="auto", remoteAllowed=True), 400, "BAD_REQUEST")
        self.assertFails(self.analyze(context="맥락", remoteAllowed=True), 400, "BAD_REQUEST")
        self.assertEqual(self.analyze(remoteAllowed=True)[0], 200)


class AdvisorApiTest(ServerCase):
    def health(self, authenticated):
        client = self.connect()
        headers = {"Authorization": "Bearer " + TOKEN} if authenticated else {}
        client.request("GET", "/v1/health", headers=headers)
        response = client.getresponse()
        return response.status, response.headers, json.loads(response.read())

    def test_advisor_header_exposes_only_label_after_auth(self):
        env = {"GHOST_LLM_BASE_URL": "http://127.0.0.1:11434/v1", "GHOST_LLM_MODEL": "synthetic-profile"}
        with patch.dict(os.environ, env), patch("server.ghost_api.prompt_advisor._complete") as complete:
            complete.return_value = (dict(status="suggest", skill="format", tip="읽기 쉬워.",
                                          addition="결정 사항부터 정리해줘."), "ollama", (5, 2))
            self.serve(passes)
            status, headers, _ = self.health(False)
            self.assertEqual(status, 401)
            self.assertNotIn("X-Ghost-Advisor", headers)
            status, headers, body = self.health(True)
            self.assertEqual(status, 200)
            self.assertEqual(headers["X-Ghost-Advisor"], "ollama")
            self.assertNotIn("synthetic-profile", str(headers))
            self.assertEqual(set(body), {"ok", "version"})
            self.assertFails(self.call("POST", "/v1/advise", REQUEST), 400, "BAD_REQUEST")
            data = REQUEST | {"remoteAllowed": True, "text": "팀 회의록 정리해줘."}
            self.assertFails(self.call("POST", "/v1/advise", data, {"Origin": "null"}), 401, "UNAUTHORIZED")
            complete.assert_not_awaited()
            status, result = self.call("POST", "/v1/advise", data)
            self.assertEqual((status, result["status"]), (200, "suggest"))
            self.assertEqual(self.call("POST", "/v1/advise", data)[1], result)
            self.assertFails(self.call("POST", "/v1/analyze", data), 400, "BAD_REQUEST")
            self.assertEqual(self.stats()["measuredCoachTokens"], 7)
            complete.assert_awaited_once()

    def test_unconfigured_health_omits_header(self):
        with patch.dict(os.environ, {"GHOST_LLM_BASE_URL": "", "GHOST_LLM_API_KEY": ""}):
            self.serve(passes)
            self.assertNotIn("X-Ghost-Advisor", self.health(True)[1])


class EngineTest(ServerCase):
    def test_missing_engine_is_reported(self):
        from unittest import mock

        with mock.patch.dict("sys.modules", {"engine.ghost_ai.engine": None}):
            self.serve(None)
        self.assertFails(self.call("GET", "/v1/health"), 503, "UNAVAILABLE")
        self.assertFails(self.analyze(), 503, "UNAVAILABLE")
        self.assertEqual(self.stats()["analyzed"], 0)

    def test_engine_errors_are_mapped_without_leaking(self):
        errors = {"value": ValueError(SECRET), "offline": ConnectionError(SECRET), "timeout": TimeoutError(SECRET)}

        async def broken(request):
            raise errors[request["requestId"]]

        self.serve(broken)
        with self.assertLogs("ghost_api", logging.ERROR) as logs:
            for name, status, code in (("value", 500, "INTERNAL"), ("offline", 503, "UNAVAILABLE"), ("timeout", 504, "TIMEOUT")):
                result = self.analyze(requestId=name, text=SECRET)
                self.assertFails(result, status, code)
                self.assertNotIn(SECRET, result[1]["message"])
        self.assertNotIn(SECRET, "\n".join(logs.output))
        self.assertEqual(self.stats()["analyzed"], 0)

    def test_invalid_engine_answers_are_rejected(self):
        cases = {
            "ids": {"requestId": "other"}, "draft": {"draftId": "other"}, "extra": {SECRET: SECRET},
            "invariant": {"status": "tip", "tip": " "}, "mock": {"usage": {"engine": "mock"}},
            "remote": {"usage": {"engine": "remote"}}, "encoding": {"tip": "\ud800"},
        }

        async def wrong(request):
            return answer(request, **{**cases, "none": {}}[request["draftId"]]) if request["draftId"] != "none" else None

        self.serve(wrong)
        with self.assertLogs("ghost_api", logging.ERROR) as logs:
            for name in [*cases, "none"]:
                with self.subTest(name):
                    self.assertFails(self.analyze(requestId=f"r-{name}", draftId=name), 500, "INTERNAL")
        self.assertNotIn(SECRET, "\n".join(logs.output))

    def test_timeout_drops_the_late_answer(self):
        gate = Gate()
        self.serve(gate, timeout=0.1)
        self.assertFails(self.analyze(), 504, "TIMEOUT")
        self.assertTrue(gate.cancelled.wait(2))
        self.assertEqual(self.stats()["analyzed"], 0)

    def test_blocking_engine_does_not_block_the_api(self):
        async def blocking(request):
            time.sleep(0.6)
            return answer(request)

        self.serve(blocking, timeout=0.1)
        started = time.monotonic()
        self.assertFails(self.analyze(), 504, "TIMEOUT")
        self.assertEqual(self.stats()["analyzed"], 0)
        self.assertLess(time.monotonic() - started, 0.5)

    def test_mock_uses_a_temporary_database(self):
        self.serve(None, kind="mock")
        temporary = self.app.state.service._temp_dir
        self.assertEqual(self.analyze()[1]["usage"]["engine"], "mock")
        self.assertTrue((temporary / "ghost.sqlite3").exists())
        self.assertEqual(list(self.folder.iterdir()), [])
        self.doCleanups()
        self.assertFalse(temporary.exists())


class DuplicateTest(ServerCase):
    def test_simultaneous_requests_run_once(self):
        gate = Gate(usage={"basis": "measured", "inputTokens": 7, "outputTokens": 5})
        self.serve(gate)
        with ThreadPoolExecutor(5) as pool:
            results = [pool.submit(self.analyze) for _ in range(5)]
            self.assertTrue(gate.started.wait(2))
            self.assertFails(self.analyze(text="다른 내용"), 400, "BAD_REQUEST")
            gate.release.set()
            bodies = [result.result() for result in results]
        self.assertTrue(all(body == bodies[0] and body[0] == 200 for body in bodies))
        self.assertEqual(self.analyze(), bodies[0])
        stats = self.stats()
        self.assertEqual((gate.calls, stats["analyzed"], stats["measuredCoachTokens"]), (1, 1, 12))

    def test_expired_cache_never_reruns(self):
        gate = Gate()
        gate.release.set()
        self.serve(gate)
        self.assertEqual(self.analyze()[0], 200)
        original, service.CACHE_SECONDS = service.CACHE_SECONDS, -1
        self.addCleanup(setattr, service, "CACHE_SECONDS", original)
        self.assertFails(self.analyze(), 400, "BAD_REQUEST")
        self.assertEqual((gate.calls, self.stats()["analyzed"]), (1, 1))

    def test_failed_local_request_can_retry_but_remote_cannot(self):
        calls = []

        async def flaky(request):
            calls.append(request["requestId"])
            if calls.count(request["requestId"]) == 1:
                raise ValueError
            return answer(request)

        self.serve(flaky)
        self.assertFails(self.analyze(), 500, "INTERNAL")
        self.assertEqual(self.analyze()[0], 200)
        self.assertFails(self.analyze(requestId="remote", remoteAllowed=True), 500, "INTERNAL")
        self.assertFails(self.analyze(requestId="remote", remoteAllowed=True), 400, "BAD_REQUEST")
        self.assertEqual((calls, self.stats()["analyzed"]), (["req-1", "req-1", "remote"], 1))

    def test_events_are_counted_once(self):
        self.serve(passes)
        body = {"eventId": "e1", "draftId": "d", "revision": 1, "kind": "kept", "skill": "goal"}
        for _ in range(2):
            self.assertEqual(self.call("POST", "/v1/events", body), (200, {"ok": True}))
        self.assertFails(self.call("POST", "/v1/events", {**body, "kind": "applied"}), 400, "BAD_REQUEST")
        self.assertEqual((self.stats()["kept"], self.stats()["applied"]), (1, 0))


class CancelTest(ServerCase):
    def start_and_disconnect(self, gate, count=1):
        connections = []
        for _ in range(count):
            connection = self.connect()
            connection.request(
                "POST", "/v1/analyze", json.dumps(REQUEST).encode(),
                {"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
            )
            connections.append(connection)
        self.assertTrue(gate.started.wait(2))
        return connections

    def test_disconnect_cancels_and_is_not_counted(self):
        gate = Gate()
        self.serve(gate)
        self.start_and_disconnect(gate)[0].close()
        self.assertTrue(gate.cancelled.wait(2))
        gate.release.set()
        self.assertEqual(self.stats()["analyzed"], 0)
        self.assertEqual(self.analyze()[0], 200)
        self.assertEqual(self.stats()["analyzed"], 1)

    def test_other_waiter_keeps_the_analysis(self):
        gate = Gate()
        self.serve(gate)
        first, second = self.start_and_disconnect(gate, 2)
        entry = self.app.state.service._entries["req-1"]
        while entry.waiters < 2:
            time.sleep(0.005)
        first.close()
        while entry.waiters > 1:
            time.sleep(0.005)
        gate.release.set()
        self.assertEqual(second.getresponse().status, 200)
        self.assertFalse(gate.cancelled.is_set())

    def test_delete_during_analysis_leaves_nothing(self):
        gate = Gate(usage={"basis": "estimated", "inputTokens": 1, "outputTokens": 1})
        self.serve(gate)
        before = self.stats()
        with ThreadPoolExecutor(1) as pool:
            running = pool.submit(self.analyze)
            self.assertTrue(gate.started.wait(2))
            self.assertEqual(self.call("DELETE", "/v1/history"), (200, {"ok": True}))
            gate.release.set()
            self.assertEqual(running.result()[0], 200)
        self.assertEqual(self.stats(), before)
        self.assertFails(self.analyze(), 400, "BAD_REQUEST")
        self.assertEqual((gate.calls, self.stats()), (1, before))

    def test_deleted_event_is_not_counted_again(self):
        self.serve(passes)
        body = {"eventId": "e1", "draftId": "d", "revision": 1, "kind": "kept", "skill": "goal"}
        self.call("POST", "/v1/events", body)
        self.call("DELETE", "/v1/history")
        self.assertEqual(self.call("POST", "/v1/events", body), (200, {"ok": True}))
        self.assertEqual(self.stats()["kept"], 0)

    def test_concurrent_events_and_deletes_stay_consistent(self):
        self.serve(passes)
        stop = threading.Event()

        def write(worker):
            sent = 0
            while not stop.is_set():
                body = {"eventId": f"{worker}-{sent}", "draftId": "d", "revision": 1, "kind": "kept", "skill": "goal"}
                self.assertEqual(self.call("POST", "/v1/events", body)[0], 200)
                sent += 1

        with ThreadPoolExecutor(3) as pool:
            writers = [pool.submit(write, n) for n in range(3)]
            for _ in range(5):
                self.assertEqual(self.call("DELETE", "/v1/history")[0], 200)
            stop.set()
            for writer in writers:
                writer.result()
        self.call("DELETE", "/v1/history")
        self.assertEqual(self.stats()["kept"], 0)


class PrivacyTest(ServerCase):
    def test_text_never_reaches_disk(self):
        async def suggests(request):
            return answer(request, status="suggest", suggestionId="s", rewrite=f"개선 {SECRET}", tip=f"팁 {SECRET}")

        self.serve(suggests)
        self.assertEqual(self.analyze(text=SECRET, context=SECRET)[0], 200)
        self.stats()
        files = list(self.folder.iterdir())
        self.assertTrue(files)
        for file in files:
            self.assertNotIn(SECRET.encode(), file.read_bytes(), file.name)


if __name__ == "__main__":
    unittest.main()

"""One-way integration with the real engine and a synthetic loopback transport."""
import asyncio
import json
import os
import unittest
from unittest.mock import patch

from server.ghost_api import prompt_advisor
from server.ghost_api.config import Config
from server.ghost_api.errors import ApiError
from server.ghost_api.service import Service
from server.tests.support import TOKEN, ServerCase, request
from server.tests.test_advisor import OLLAMA, GOOGLE, OPENAI, payload

ENV = OLLAMA | {"GHOST_ONEWAY": "1"}
TEXT = "동아리 회비 관리할 엑셀 장부 만들어 줘"
CHOICE = {"status": "suggest", "skill": "skills", "tip": "회비를 더해도 합계를 매번 고칠 필요가 없어.",
          "addition": "새로운 회비 내역을 입력하면 합계 수식이 자동으로 갱신되도록 해줘."}


class IntegratedTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.http = self.enterContext(patch.object(prompt_advisor, "HTTPConnection"))
        self.https = self.enterContext(patch.object(prompt_advisor, "HTTPSConnection"))
        self.addCleanup(self.https.assert_not_called)
        legacy = self.enterContext(patch("engine.ghost_ai.provider.complete", return_value=None))
        self.addCleanup(legacy.assert_not_awaited)
        self.response = self.http.return_value.getresponse.return_value.__enter__.return_value
        self.response.status = 200
        self.response.read.return_value = payload(CHOICE)

    def setup_service(self, env=ENV):
        with patch.dict(os.environ, env, clear=True):
            self.service = Service(Config(TOKEN, 0, "real", None, enable_remote=True))
        self.addAsyncCleanup(self.service.close)

    async def run_review(self, uid="req", text=TEXT, **changes):
        draft = request(requestId=uid, text=text, **changes)
        return await self.service.analyze(draft, asyncio.Event().wait)

    async def test_only_local_explicit_configuration_can_activate(self):
        for i, env in enumerate((OLLAMA, ENV | {"GHOST_LLM_MODEL": "hosted:cloud"},
                                 GOOGLE | {"GHOST_ONEWAY": "1"}, OPENAI | {"GHOST_ONEWAY": "1"},
                                 ENV | {"GHOST_LLM_BASE_URL": "http://localhost:9000/v1"})):
            self.setup_service(env)
            self.assertIsNone(self.service.oneway)
            self.assertNotEqual((await self.run_review(str(i))).usage.model, "ghost-oneway")
        self.http.assert_not_called()

    async def test_grounded_payload_is_private_and_no_second_model_runs(self):
        self.setup_service(ENV | OPENAI)
        values = await asyncio.gather(*(self.run_review() for _ in range(4)))
        self.assertTrue(all(v == values[0] for v in values))
        result = values[0]
        self.assertEqual(result.rewrite, TEXT + ". " + CHOICE["addition"])
        self.assertEqual((result.usage.engine, result.usage.model), ("local", "ghost-oneway"))
        self.assertEqual(result.usage.inputTokens, 8)
        sent = self.http.return_value.request
        sent.assert_called_once()
        method, path, body, headers = sent.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/chat/completions"))
        self.assertNotIn("Authorization", headers)
        content = json.loads(json.loads(body)["messages"][1]["content"])
        self.assertIn("합계", str(content["guides"]))
        self.assertNotIn("납부 여부", str(content))
        for private in (TOKEN, "requestId", "draftId", "recentMisses", OPENAI["OPENAI_API_KEY"]):
            self.assertNotIn(private, body.decode())
        self.assertEqual((await self.service.stats()).measuredCoachTokens, 11)

    async def test_same_revision_is_rebound_but_never_double_counted(self):
        self.setup_service()
        one, two = await asyncio.gather(self.run_review("one"), self.run_review("two"))
        self.assertNotEqual(one.requestId, two.requestId)
        self.assertNotEqual(one.suggestionId, two.suggestionId)
        self.assertEqual(one.rewrite, two.rewrite)
        self.assertEqual({one.usage.basis, two.usage.basis}, {"measured", "none"})
        self.assertEqual((await self.service.stats()).measuredCoachTokens, 11)
        self.http.assert_called_once()
        await self.run_review("next", revision=2)
        self.assertEqual(self.http.call_count, 2)
        await self.service.clear()
        await self.run_review("cleared", revision=2)
        self.assertEqual(self.http.call_count, 3)

    async def test_skips_auto_secrets_context_and_quick_choices(self):
        self.setup_service()
        for i, options in enumerate((
            {"mode": "auto"}, {"source": "ocr"}, {"context": "자료"},
            {"text": "이 PPT 좀 줄여줘."}, {"text": "이 PPT 좀 줄여줘.", "choiceId": "body"},
            {"text": TEXT + " " + TOKEN}, {"text": TEXT + " a@example.invalid"},
            {"text": "이 PPT 좀 줄여줘. 출처는 지워줘.", "choiceId": "body"}
        )):
            await self.run_review(str(i), **options)
        self.http.assert_not_called()

    async def test_fallback_preserves_usage_and_never_retries(self):
        self.setup_service()
        baseline = await self.run_review("background", mode="auto")
        for i, raw in enumerate(({"status": "pass", "skill": "none", "tip": "", "addition": None},
                                 CHOICE | {"addition": "합계에 10을 더해줘."}, {"addition": [0]})):
            self.response.read.return_value = payload(raw)
            result = await self.run_review(str(i))
            self.assertEqual(result.rewrite, baseline.rewrite)
            self.assertEqual(result.usage.model, baseline.usage.model)
            self.assertEqual(result.usage.basis, "measured")
        self.response.status = 307
        self.assertEqual((await self.run_review("redirect")).rewrite, baseline.rewrite)
        self.assertEqual(self.http.call_count, 4)
        self.assertEqual((await self.service.stats()).measuredCoachTokens, 33)

    async def test_timeout_and_disconnect_cancel_transport(self):
        self.setup_service()
        started, stopped = asyncio.Event(), asyncio.Event()

        async def slow(*args, **kwargs):
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()

        with patch.object(prompt_advisor, "_complete", side_effect=slow):
            with patch("server.ghost_api.local_coach._TIMEOUT", .25):
                self.assertEqual((await self.run_review("timeout")).status, "suggest")
            self.assertTrue(stopped.is_set())
            started.clear()
            stopped.clear()
            gone = asyncio.Event()
            task = asyncio.create_task(self.service.analyze(request(text=TEXT), gone.wait))
            await asyncio.wait_for(started.wait(), 2)
            gone.set()
            with self.assertRaises(ApiError):
                await task
            await asyncio.wait_for(stopped.wait(), 2)


class LocalAPI(ServerCase):
    def test_real_http_route_header_and_preview(self):
        with patch.dict(os.environ, ENV, clear=True):
            self.serve(None)
        client = self.connect()
        client.request("GET", "/v1/health", headers={"Authorization": "Bearer " + TOKEN})
        response = client.getresponse()
        self.assertEqual(response.getheader("X-Ghost-Oneway"), "1")
        self.assertEqual(response.getheader("X-Ghost-Advisor"), "ollama")
        response.read()
        with patch.object(prompt_advisor, "_complete", return_value=(CHOICE, "ollama", (9, 3))) as send:
            code, data = self.analyze(text=TEXT)
            self.assertEqual(code, 200)
            self.assertEqual(data["rewrite"], TEXT + ". " + CHOICE["addition"])
            self.assertEqual(data["usage"]["model"], "ghost-oneway")
            self.assertEqual(self.stats()["measuredCoachTokens"], 12)
            send.assert_awaited_once()

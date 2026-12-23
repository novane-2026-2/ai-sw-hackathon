"""No sockets, environment secrets or provider credentials are used in these tests."""
import asyncio
import unittest
from unittest.mock import patch

from server.ghost_api.config import Config, load_config
from server.ghost_api.models import AnalyzeRequest
from server.ghost_api.service import Service
from tools.dev import environments


class RemoteTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.configure = self.enterContext(patch("engine.ghost_ai.provider.configuration"))
        self.configure.return_value = ("https://api.openai.com/v1", "synthetic", object())
        self.send = self.enterContext(patch("engine.ghost_ai.provider.complete", return_value=None))

    def start(self, enabled=True):
        config = Config("0" * 64, 0, "real", None, enable_remote=enabled)
        self.service = Service(config)
        self.addAsyncCleanup(self.service.close)

    async def ask(self, id="a", **changes):
        req = dict(requestId=id, draftId="draft", revision=1, platform="other", source="manual",
                   text="MCP가 뭐야?", context="", mode="ask", choiceId=None, level=2, remoteAllowed=True)
        return await self.service.analyze(AnalyzeRequest.model_validate(req | changes), asyncio.Event().wait)

    async def test_disabled_by_default_even_with_an_approved_command(self):
        self.start(False)
        self.assertIsNone(self.service.remote_target)
        self.assertEqual((await self.ask()).usage.engine, "local")
        self.configure.assert_not_called()
        self.send.assert_not_awaited()

    async def test_missing_or_invalid_provider_never_enables_remote(self):
        for i, settings in enumerate((None, ("http://example.invalid", "demo", object()),
                                      ("https://example.invalid?token=invalid", "demo", object()))):
            self.configure.return_value = settings
            self.start()
            self.assertIsNone(self.service.remote_target)
            self.assertEqual((await self.ask(str(i))).usage.engine, "local")
        self.send.assert_not_awaited()

    async def test_consent_is_one_request_and_never_includes_context_or_history(self):
        self.start()
        self.assertEqual(self.service.remote_target, "openai")
        tip = {"status": "tip", "skill": "mcp", "tip": "문서 조회에 활용해 봐.", "addition": None}
        self.send.return_value = (tip, "private-configuration", (5, 2))
        result = await self.ask()
        self.assertEqual(result.usage.engine, "remote")
        self.assertNotIn("private-configuration", result.model_dump_json())
        self.assertEqual(result, await self.ask())
        for i, data in enumerate((
            {"remoteAllowed": False}, {"source": "ocr"}, {"text": "문의 ghost@example.invalid"},
            {"mode": "review", "choiceId": "body", "text": "이 PPT 좀 줄여줘."},
            {"mode": "auto", "remoteAllowed": False},
        )):
            other = await self.ask(str(i), **data)
            self.assertEqual(other.usage.engine, "local")
        self.send.assert_awaited_once_with("MCP가 뭐야?", "ask", 2)
        self.assertEqual((await self.service.stats()).measuredCoachTokens, 7)

    async def test_review_and_fallback_do_not_retry_or_lose_usage(self):
        self.start()
        data = {"mode": "review", "source": "accessibility", "text": "GHOST 2026 회의용 초안을 검토해줘."}
        advice = dict(status="suggest", skill="format", addition="결정된 사항을 먼저 보여줘.", tip="결론을 찾기 쉬워.")
        self.send.return_value = (advice, "demo", (8, 3))
        self.assertEqual((await self.ask(**data)).usage.engine, "remote")
        self.send.return_value = (None, "demo", (4, 2))
        self.assertEqual((await self.ask("b", **data)).usage.engine, "local")
        self.assertEqual((await self.service.stats()).measuredCoachTokens, 17)
        self.assertEqual(self.send.await_count, 2)

    def test_env_opt_in_is_exact_and_never_propagates_to_vite_or_smoke(self):
        source = {"GHOST_ENABLE_REMOTE": "1", "GHOST_LLM_MODEL": "demo", "GHOST_API_TOKEN": "0" * 64}
        self.assertTrue(load_config(source).enable_remote)
        self.assertFalse(load_config(source | {"GHOST_ENABLE_REMOTE": "true"}).enable_remote)
        self.assertFalse(load_config(source | {"GHOST_ENGINE": "mock"}).enable_remote)
        for flags in ([], ["--workspace"], ["--smoke"]):
            ui, desktop = environments(source, flags)
            self.assertFalse(set(ui) & set(source))
            self.assertNotIn("GHOST_API_TOKEN", desktop)
            self.assertEqual("GHOST_LLM_MODEL" in desktop, not flags)

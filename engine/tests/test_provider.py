import asyncio
from http.client import HTTPException
import json
import os
import unittest
from unittest.mock import patch

from engine.ghost_ai import provider


class ProviderTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.env = self.enterContext(patch.dict(os.environ, {
            "GHOST_LLM_BASE_URL": "https://example.invalid/v1/",
            "GHOST_LLM_MODEL": "test-model",
            "GHOST_LLM_API_KEY": "fake",
        }))
        self.https = self.enterContext(patch.object(provider, "HTTPSConnection"))
        self.http = self.enterContext(patch.object(provider, "HTTPConnection"))
        self.conn = self.https.return_value
        self.response = self.conn.getresponse.return_value.__enter__.return_value
        self.response.status = 200
        self.candidate = {"status": "tip", "skill": "model", "tip": "비교해 봐.", "addition": None}
        self.envelope = {
            "choices": [{"message": {"content": json.dumps(self.candidate)}}],
            "usage": {"prompt_tokens": 24, "completion_tokens": 8},
        }

    async def call(self):
        self.response.read.return_value = json.dumps(self.envelope).encode()
        return await provider.complete("모델 선택", "ask", 2)

    async def test_one_post_and_only_permitted_fields(self):
        self.assertEqual(await self.call(), (self.candidate, "test-model", (24, 8)))
        self.conn.request.assert_called_once()
        method, path, body, headers = self.conn.request.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/chat/completions"))
        self.assertEqual(headers["Authorization"], "Bearer fake")
        payload = json.loads(body)
        self.assertEqual(payload["model"], "test-model")
        self.assertEqual(json.loads(payload["messages"][1]["content"]),
                         {"text": "모델 선택", "mode": "ask", "level": 2})
        self.conn.close.assert_called_once()

    async def test_invalid_candidate_keeps_real_usage(self):
        for content in ("bad json", "[]", None):
            with self.subTest(content=content):
                self.envelope["choices"][0]["message"]["content"] = content
                self.assertEqual(await self.call(), (None, "test-model", (24, 8)))
        self.envelope["choices"] = []
        self.assertEqual(await self.call(), (None, "test-model", (24, 8)))

    async def test_usage_requires_two_nonnegative_ints(self):
        for count in (-1, True, "12", None):
            with self.subTest(count=count):
                self.envelope["usage"]["prompt_tokens"] = count
                self.assertIsNone((await self.call())[2])

    async def test_empty_usage_is_not_measured(self):
        self.envelope["usage"] = {"prompt_tokens": 0, "completion_tokens": 0}
        self.assertIsNone((await self.call())[2])

    async def test_no_implicit_network(self):
        self.assertIsNone(await provider.complete("요약", "auto", 1))
        for key in ("GHOST_LLM_BASE_URL", "GHOST_LLM_MODEL", "GHOST_LLM_API_KEY"):
            with patch.dict(os.environ, {key: " "}):
                self.assertIsNone(await self.call())
        for base in ("http://example.invalid", "https://user@example.invalid/v1",
                     "https://example.invalid/v1?key=value", "https://example.invalid:bad"):
            with patch.dict(os.environ, {"GHOST_LLM_BASE_URL": base}):
                self.assertIsNone(await self.call())
        self.https.assert_not_called()
        self.http.assert_not_called()

    async def test_loopback_full_endpoint(self):
        self.http.return_value = self.conn
        self.env["GHOST_LLM_BASE_URL"] = "http://127.0.0.1:8999/v1/chat/completions"
        await self.call()
        self.http.assert_called_once_with("127.0.0.1", 8999, timeout=5)
        self.assertEqual(self.conn.request.call_args.args[1], "/v1/chat/completions")

    async def test_refuse_redirect_and_bad_replies(self):
        self.response.status = 302
        self.assertIsNone(await self.call())
        self.conn.request.assert_called_once()
        self.response.read.assert_not_called()
        self.response.status = 200
        for data in (b"invalid", b"x" * (provider._LIMIT + 1)):
            self.response.read.return_value = data
            self.assertIsNone(await provider.complete("요약", "review", 1))
        for failure in (OSError(), HTTPException(), TimeoutError()):
            self.conn.request.side_effect = failure
            self.assertIsNone(await self.call())
        self.assertEqual(self.conn.close.call_count, 6)

    async def test_async_deadline_and_caller_cancellation(self):
        async def stall(*_):
            await asyncio.sleep(10)

        with patch.object(provider.asyncio, "to_thread", stall):
            with patch.object(provider, "_TIMEOUT", 0.01):
                self.assertIsNone(await self.call())
            task = asyncio.create_task(self.call())
            await asyncio.sleep(0)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

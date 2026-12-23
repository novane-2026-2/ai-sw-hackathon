"""Exercise the built-in OpenAI transport with synthetic data and no sockets."""
from http.client import HTTPS_PORT
import json
import os
import unittest
from unittest.mock import patch

from engine.ghost_ai import provider


class OpenAIDefaultTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"OPENAI_API_KEY": "dummy-openai"}, clear=True))
        self.https = self.enterContext(patch.object(provider, "HTTPSConnection"))
        self.http = self.enterContext(patch.object(provider, "HTTPConnection"))
        self.conn = self.https.return_value
        self.response = self.conn.getresponse.return_value.__enter__.return_value
        self.response.status = 200

    async def test_key_only_uses_openai_structured_output(self):
        candidate = {"status": "tip", "skill": "model", "tip": "작업별로 비교해 봐.", "addition": None}
        self.response.read.return_value = json.dumps({
            "choices": [{"message": {"content": json.dumps(candidate)}}],
            "usage": {"prompt_tokens": 40, "completion_tokens": 12},
        }).encode()
        result = await provider.complete("모델 선택", "ask", 2)
        self.assertEqual(result, (candidate, "gpt-5.4-mini", (40, 12)))
        self.http.assert_not_called()
        self.https.assert_called_once()
        args, kwargs = self.https.call_args
        self.assertEqual(args[0], "api.openai.com")
        port = args[1] if len(args) > 1 else kwargs.get("port")
        self.assertEqual(HTTPS_PORT if port is None else port, 443)
        self.conn.request.assert_called_once()
        method, path, body, headers = self.conn.request.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/chat/completions"))
        self.assertEqual(headers["Authorization"], "Bearer dummy-openai")
        payload = json.loads(body)
        self.assertNotIn("dummy-openai", json.dumps(payload))
        self.assertEqual(payload["model"], "gpt-5.4-mini")
        self.assertIs(payload["store"], False)
        self.assertNotIn("max_tokens", payload)
        self.assertIs(type(payload["max_completion_tokens"]), int)
        self.assertGreater(payload["max_completion_tokens"], 0)
        output = payload["response_format"]
        self.assertEqual(output["type"], "json_schema")
        self.assertTrue(output["json_schema"]["name"])
        self.assertIs(output["json_schema"]["strict"], True)
        schema = output["json_schema"]["schema"]
        self.assertEqual(schema["type"], "object")
        self.assertIs(schema["additionalProperties"], False)
        self.assertEqual(set(schema["properties"]), set(candidate))
        self.assertCountEqual(schema["required"], candidate.keys())
        self.conn.close.assert_called_once()

    async def test_custom_endpoint_never_inherits_openai_key(self):
        for base in ("https://example.invalid/v1", "http://127.0.0.1:8999/v1"):
            for model in ("", "custom-model"):
                with self.subTest(base=base, model=model), patch.dict(os.environ, {
                    "GHOST_LLM_BASE_URL": base, "GHOST_LLM_MODEL": model,
                }):
                    self.assertIsNone(await provider.complete("출력 형식 점검", "review", 1))
                    self.https.assert_not_called()
                    self.http.assert_not_called()

    async def test_auto_stays_local_even_with_openai_key(self):
        self.assertIsNone(await provider.complete("작성 중인 초안", "auto", 1))
        self.https.assert_not_called()
        self.http.assert_not_called()

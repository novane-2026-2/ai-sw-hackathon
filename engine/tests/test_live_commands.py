"""Exercise explicit CLI opt-in and stop conditions without secrets or sockets."""
import io
from contextlib import redirect_stdout
import json
import os
import unittest
from unittest.mock import patch

from engine.ghost_ai import benchmark, check_model, provider


class LiveCommandTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {"OPENAI_API_KEY": "synthetic-placeholder"}, clear=True))
        self.exchange = self.enterContext(patch.object(provider, "exchange"))
        self.output = self.enterContext(redirect_stdout(io.StringIO()))

    async def test_remote_smoke_checks_accepted_response(self):
        answer = {"status": "tip", "skill": "context", "tip": "예시를 구분해 봐.", "addition": None}
        self.exchange.return_value = json.dumps({
            "choices": [{"message": {"content": json.dumps(answer)}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 30, "completion_tokens": 9},
        }).encode()
        result = await check_model.check()
        self.assertTrue(result["validated"])
        self.assertEqual((result["inputTokens"], result["outputTokens"]), (30, 9))
        self.exchange.assert_called_once()
        self.assertNotIn("예시를 구분", json.dumps(result, ensure_ascii=False))
        self.exchange.return_value = None
        self.assertFalse((await check_model.check())["validated"])

    async def test_offline_even_with_credentials(self):
        with patch("sys.argv", ["benchmark", "--limit", "1"]):
            await benchmark.main()
        self.exchange.assert_not_called()
        report = json.loads(self.output.getvalue())
        self.assertEqual(report["mode"], "offline")
        self.assertIsNone(report["savedPercent"])

    async def test_synthetic_pair_through_cli(self):
        self.exchange.return_value = json.dumps({
            "choices": [{"message": {"content": "def add(a, b): return a + b"}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 45, "completion_tokens": 9},
        }).encode()
        with patch("sys.argv", ["benchmark", "--live", "--limit", "1"]):
            await benchmark.main()
        report = json.loads(self.output.getvalue())
        self.assertEqual(report["comparable"], 1)
        self.assertEqual(report["pairedBaselineTokens"], 54)
        self.assertEqual(report["savedPercent"], 0)
        self.assertEqual(self.exchange.call_count, 2)
        self.assertNotIn("synthetic-placeholder", self.output.getvalue())
        self.assertNotIn("def add", self.output.getvalue())

    async def test_no_repeated_calls_when_provider_is_unreachable(self):
        self.exchange.side_effect = OSError("synthetic transport error")
        with patch("sys.argv", ["benchmark", "--live"]), self.assertRaises(SystemExit) as stopped:
            await benchmark.main()
        self.assertIn("Stopped", str(stopped.exception))
        self.exchange.assert_called_once()

    async def test_missing_config_makes_no_requests(self):
        with patch("sys.argv", ["benchmark", "--live"]), patch.object(benchmark, "configured", return_value=False):
            with self.assertRaises(SystemExit) as stopped:
                await benchmark.main()
        self.assertIn("No request sent", str(stopped.exception))
        self.exchange.assert_not_called()

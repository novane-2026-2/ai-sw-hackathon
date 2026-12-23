"""Offline checks: neither a real network connection nor a configured model is used."""
import asyncio
import json
import os
import unittest
from unittest.mock import patch

from engine.ghost_ai import provider
from tools import compare_oneway as runner


LOCAL = {"GHOST_LLM_BASE_URL": "http://localhost:11434/v1", "GHOST_LLM_MODEL": "fixture:1"}


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, LOCAL, clear=True))
        self.conn = self.enterContext(patch.object(runner.advisor, "HTTPConnection"))
        self.enterContext(patch.object(runner.advisor, "HTTPSConnection", side_effect=AssertionError("cloud")))

    def test_dry_run_never_calls_model_even_when_configured(self):
        report = asyncio.run(runner.compare())
        self.assertEqual(report["state"], "dry_run")
        self.assertEqual(report["modelCalls"], 0)
        self.assertEqual(report["cases"], 10)
        self.assertGreater(report["plannedOnewayRoutes"], 0)
        self.assertEqual(asyncio.run(runner.compare(limit=11))["cases"], 11)
        for limit in (-1, 0, 1001, True):
            with self.assertRaises(ValueError):
                asyncio.run(runner.compare(limit=limit))
        self.conn.assert_not_called()

    def test_only_explicit_loopback_with_non_cloud_model(self):
        for change in ({"GHOST_LLM_MODEL": ""}, {"GHOST_LLM_MODEL": "example:cloud"},
                       {"GHOST_LLM_MODEL": "CLOUD/remote"}, {"GHOST_LLM_BASE_URL": ""},
                       {"GHOST_LLM_BASE_URL": "http://127.0.0.1:11434/v1@host"},
                       {"GHOST_LLM_BASE_URL": "https://api.openai.com/v1"}):
            with patch.dict(os.environ, change):
                report = asyncio.run(runner.compare(live=True))
                self.assertEqual(report["state"], "configure_local_url_and_model")
        self.conn.assert_not_called()

    def test_bare_control_uses_standard_system_message_and_no_keys(self):
        reply = self.conn.return_value.getresponse.return_value.__enter__.return_value
        reply.status = 200
        raw = dict(status="pass", skill="none", addition=None, tip="")
        reply.read.return_value = json.dumps({
            "choices": [{"message": {"content": json.dumps(raw)}}],
            "usage": {"prompt_tokens": 7, "completion_tokens": 9},
        }).encode()
        with patch.dict(os.environ, {"GHOST_LLM_API_KEY": "not-for-local"}):
            report = asyncio.run(runner.compare(live=True, limit=1))
        calls = self.conn.return_value.request.call_args_list
        self.assertEqual(len(calls), 2)  # first task is a local clarification
        self.assertEqual(json.loads(calls[0].args[2])["messages"][0]["content"], provider._SYSTEM)
        self.assertNotEqual(json.loads(calls[1].args[2])["messages"][0]["content"], provider._SYSTEM)
        self.assertTrue(all("Authorization" not in c.args[3] for c in calls))
        self.assertEqual(report["arms"]["plain"]["inputTokens"], 7)
        self.assertEqual(report["arms"]["advise"]["outputTokens"], 9)
        self.assertEqual(report["arms"]["oneway"]["modelRoutes"], 0)
        self.assertIsNone(report["arms"]["local"]["inputTokens"])

    def test_timeout_and_rejection_keep_unknown_totals_and_do_not_expose_text(self):
        async def complete(target, text, seconds, *, bare=False, grounding=None):
            if bare:
                raise TimeoutError("response contents must remain private")
            return {"unexpected": "model output text"}, "ollama", (5, 7)

        with patch.object(runner.advisor, "_complete", side_effect=complete):
            report = asyncio.run(runner.compare(live=True))
        self.assertEqual(report["state"], "no_valid_model_output")
        self.assertIsNone(report["quality"])
        self.assertEqual(report["arms"]["plain"]["fallbackOrUnavailable"], 10)
        self.assertIsNone(report["arms"]["plain"]["inputTokens"])
        hybrid = report["arms"]["oneway"]
        self.assertGreater(hybrid["modelRoutes"], 0)
        self.assertEqual(hybrid["modelRoutes"], hybrid["fallbackOrUnavailable"])
        self.assertEqual(hybrid["inputTokens"], 5 * hybrid["modelRoutes"])
        encoded = json.dumps(report, ensure_ascii=False)
        for text in (*runner.CANONICAL, "response contents", "model output text", "fixture:1"):
            self.assertNotIn(text, encoded)

    def test_valid_hybrid_result_and_partial_token_reports(self):
        async def complete(target, text, seconds, *, bare=False, grounding=None):
            if grounding:
                return dict(status="suggest", skill=grounding["skill"],
                            addition="새 행의 합계가 누락되지 않도록 수식의 참조 범위를 확인해줘.",
                            tip="합계 누락을 막을 수 있어."), "ollama", (10, 15)
            return dict(status="pass", skill="none", addition=None, tip=""), "ollama", None

        with patch.object(runner.advisor, "_complete", side_effect=complete):
            report = asyncio.run(runner.compare(live=True))
        self.assertEqual(report["state"], "completed")
        self.assertGreater(report["arms"]["oneway"]["modelResultsUsed"], 0)
        self.assertIsNone(report["arms"]["plain"]["inputTokens"])
        for stats in report["arms"].values():
            self.assertEqual(sum(stats["status"].values()), 10)
            self.assertGreaterEqual(stats["elapsedMs"], stats["p95Ms"])

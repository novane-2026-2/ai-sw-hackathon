"""No live invocation, sockets or child servers. All transport boundaries are mocked."""
import asyncio
import io
import os
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

from tools import verify_ollama as check

LOCAL = {"GHOST_LLM_BASE_URL": "http://127.0.0.1:11434/v1", "GHOST_LLM_MODEL": "local-synthetic:4b"}
SOURCE = LOCAL | {"GHOST_API_TOKEN": "previous-session", "OPENAI_API_KEY": "unrelated",
                  "GHOST_ENABLE_REMOTE": "1", "GOOGLE_API_KEY": "unrelated", "GEMINI_API_KEY": "unrelated",
                  "GHOST_LLM_API_KEY": "unrelated", "HTTPS_PROXY": "not-allowed"}


class Consent(unittest.TestCase):
    def test_no_implicit_live_run_or_abbreviation(self):
        with patch.object(check, "_run") as run, redirect_stderr(io.StringIO()):
            for args in ([], ["--li"]):
                with self.assertRaises(SystemExit) as error:
                    check.main(args)
                self.assertEqual(error.exception.code, 2)
            run.assert_not_called()

    def test_child_environment_isolated_and_inputs_explicit(self):
        for env in ({}, {"GHOST_LLM_MODEL": "dummy"}, {"GHOST_LLM_BASE_URL": "http://localhost:11434/v1"},
                    LOCAL | {"GHOST_LLM_MODEL": "model:cloud"},
                    LOCAL | {"GHOST_LLM_BASE_URL": "https://generativelanguage.googleapis.com/v1beta/openai"}):
            self.assertIsNone(check.environment(env, "testing"))
        env = check.environment(SOURCE, "testing")
        self.assertEqual(env.keys(), LOCAL.keys() | {"GHOST_API_TOKEN", "GHOST_DATA_DIR", "GHOST_ENGINE",
                                                    "GHOST_ENABLE_REMOTE", "PYTHONUTF8", "PYTHONNOUSERSITE"})
        self.assertRegex(env["GHOST_API_TOKEN"], "^[0-9a-f]{64}$")
        self.assertNotEqual(env["GHOST_API_TOKEN"], check.environment(SOURCE, "testing")["GHOST_API_TOKEN"])
        self.assertEqual(env["GHOST_ENABLE_REMOTE"], "0")


class SyntheticProbe(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, SOURCE))
        self.enterContext(patch.object(check, "HTTPConnection", side_effect=AssertionError("no sockets")))
        self.child = Mock(returncode=None)
        self.child.stdout.readline = AsyncMock(return_value=b"48732\n")
        self.child.wait = AsyncMock(side_effect=self.complete)
        self.create = self.enterContext(patch.object(asyncio, "create_subprocess_exec", return_value=self.child))
        self.transport = self.enterContext(patch.object(check, "_request", side_effect=self.exchange))
        self.label = "ollama"
        self.engine = "local"
        self.model = "ollama"

    def complete(self):
        self.child.returncode = 0
        return 0

    def exchange(self, port, token, payload=None):
        self.assertEqual(port, 48732)
        self.assertEqual(token, self.create.call_args.kwargs["env"]["GHOST_API_TOKEN"])
        if payload is None:
            return {"ok": True, "version": "1.0.0"}, self.label
        self.assertEqual((payload["source"], payload["mode"], payload["remoteAllowed"]), ("manual", "review", True))
        return payload | {"status": "pass", "usage": {"engine": self.engine, "model": self.model}}, None

    async def test_single_approved_payload_and_temporary_service_cleanup(self):
        with redirect_stdout(io.StringIO()) as output:
            self.assertEqual(await check._run(), "ollama")
        self.assertEqual(output.getvalue(), "")
        self.assertEqual(self.transport.call_count, 2)
        self.child.stdin.close.assert_called_once()
        self.child.wait.assert_awaited_once()
        self.assertFalse(Path(self.create.call_args.kwargs["env"]["GHOST_DATA_DIR"]).exists())

    async def test_local_fallback_is_not_live_success(self):
        self.model = "ghost-rules-v1"
        self.assertEqual(await check._run(), "fallback")

    async def test_wrong_capability_stops_before_draft(self):
        self.label = "google"
        self.assertEqual(await check._run(), "not_ollama")
        self.assertEqual(self.transport.call_count, 1)

    async def test_wrong_engine_is_not_live_success(self):
        self.engine = "remote"
        self.assertEqual(await check._run(), "invalid_response")

    async def test_failed_probe_always_stops_child(self):
        self.transport.side_effect = [({"ok": True, "version": "1.0.0"}, "ollama"), TimeoutError()]
        with self.assertRaises(TimeoutError):
            await check._run()
        self.child.stdin.close.assert_called_once()
        self.child.wait.assert_awaited_once()
        self.assertEqual(self.transport.call_count, 2)

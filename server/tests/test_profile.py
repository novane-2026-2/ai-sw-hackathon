"""Profile regressions with a temporary SQLite DB. No HTTP server, secrets or network."""
import asyncio
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.ghost_api.config import Config
from server.ghost_api.models import AnalyzeRequest, GhostEvent
from server.ghost_api.service import Service


class ProfileTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(TemporaryDirectory()))
        self.remote = self.enterContext(patch("engine.ghost_ai.provider.complete", return_value=None))
        self.addCleanup(self.remote.assert_not_called)
        self.serial = 0
        self.start()

    def start(self, kind="real", engine=None):
        self.service = Service(Config("0" * 64, 0, kind, self.folder), engine)

    async def asyncTearDown(self):
        await self.service.close()

    async def request(self, draft, rev, mode="review", text="이 PPT 좀 줄여줘."):
        self.serial += 1
        request = AnalyzeRequest(
            requestId=f"synthetic-request-{self.serial}", draftId=draft, revision=rev, platform="other",
            source="accessibility", text=text, context="", mode=mode, choiceId=None, level=1, remoteAllowed=False,
        )
        return await self.service.analyze(request, asyncio.Event().wait)

    async def event(self, draft, rev, kind, skill="goal"):
        self.serial += 1
        event = GhostEvent(
            eventId=f"synthetic-event-{self.serial}", draftId=draft, revision=rev, kind=kind, skill=skill,
        )
        await self.service.add_event(event)
        return event

    async def header(self):
        stats, value = await self.service.stats_with_profile()
        self.assertEqual(stats, await self.service.stats())
        self.assertTrue(value.isascii())
        self.assertNotIn(" ", value)
        self.assertNotIn("synthetic", value)
        return json.loads(value)

    async def test_decisions_are_per_draft_and_undo_replaces_acceptance(self):
        copied = await self.event("copy", 1, "copied", "format")
        await self.service.add_event(copied)
        await self.event("copy", 1, "copied", "format")
        await self.event("apply", 1, "applied", "preserve")
        await self.event("decline", 1, "kept")
        await self.event("none", 1, "kept", "none")
        self.assertEqual(await self.header(), {
            "goal": [0, 0, 0, 1], "preserve": [0, 0, 1, 0], "format": [0, 0, 1, 0],
        })
        await self.event("apply", 2, "undone", "none")
        self.assertEqual((await self.header())["preserve"], [0, 0, 0, 1])
        self.assertEqual((await self.service.stats()).copied, 2)

    async def test_independent_requires_verified_revisions_and_is_capped(self):
        await self.event("unverified", 1, "independent")
        self.assertEqual(await self.header(), {})
        for i in range(9):
            draft = f"synthetic-draft-{i}"
            await self.request(draft, 1)
            await self.request(draft, 2, text="이 PPT 본문만 줄여줘.")
            await self.event(draft, 2, "independent")
            await self.event(draft, 2, "independent")
        self.assertEqual((await self.service.stats()).independent, 9)
        self.assertEqual(await self.header(), {"goal": [8, 0, 0, 0]})
        # Late events for earlier revisions revoke unearned credit.
        for i in range(2):
            await self.event(f"synthetic-draft-{i}", 1, "applied")
        self.assertEqual(await self.header(), {"goal": [7, 0, 2, 0]})

    async def test_only_repeated_manual_unresolved_revisions_are_misses(self):
        for n in range(1, 4):
            await self.request("automatic", n, mode="auto")
            await self.request("same-revision", 1)
            await self.request("ask", n, mode="ask", text="MCP가 뭐야?")
        await self.event("automatic", 3, "retry")
        await self.request("different", 1)
        await self.request("different", 2, text="이 코드의 오류를 고쳐줘.")
        self.assertEqual(await self.header(), {})
        for n in range(1, 4):
            await self.request("editor", n)
        self.assertEqual(await self.header(), {"goal": [0, 1, 0, 0]})
        await self.request("editor", 4, mode="auto", text="이 PPT 본문만 줄여줘.")
        self.assertEqual(await self.header(), {})
        for n in (1, 2):
            await self.request("declined", n)
        await self.event("declined", 2, "kept")
        self.assertEqual(await self.header(), {"goal": [0, 0, 0, 1]})

    async def test_tip_changes_after_repeated_misses_then_recovers(self):
        plain = await self.request("first", 1)
        for draft in ("one", "two"):
            await self.request(draft, 1)
            await self.request(draft, 2)
        self.assertEqual(await self.header(), {"goal": [0, 2, 0, 0]})
        targeted = await self.request("before", 1)
        self.assertNotEqual(targeted.tip, plain.tip)
        self.assertEqual(targeted.choices, plain.choices)
        await self.request("before", 2, text="이 PPT 본문만 줄여줘.")
        await self.event("before", 2, "independent")
        self.assertEqual(await self.header(), {"goal": [1, 0, 0, 0]})
        self.assertEqual((await self.request("after", 1)).tip, plain.tip)

    async def test_restart_deletion_and_no_text_on_disk(self):
        sentinel = "임시초안-보관하지말것"
        await self.request("synthetic-draft", 1, text=f"이 PPT 좀 줄여줘. {sentinel}")
        await self.request("synthetic-draft", 2, text="이 PPT 본문만 줄여줘.")
        await self.event("synthetic-draft", 2, "independent")
        kept = await self.event("synthetic-kept", 1, "kept", "format")
        expected = {"goal": [1, 0, 0, 0], "format": [0, 0, 0, 1]}
        self.assertEqual(await self.header(), expected)
        for file in self.folder.iterdir():
            self.assertNotIn(sentinel.encode(), file.read_bytes())
        await self.service.close()
        self.start()
        self.assertEqual(await self.header(), expected)
        await self.service.clear()
        await self.service.add_event(kept)
        self.assertEqual(await self.header(), {})
        await self.service.close()
        self.start()
        self.assertEqual(await self.header(), {})

    async def test_mock_and_injected_engines_keep_the_single_request_signature(self):
        await self.service.close()
        self.start("mock")
        self.assertEqual((await self.request("mock", 1)).usage.engine, "mock")
        await self.service.close()
        seen = []

        async def scripted(req):
            from server.ghost_api.mock_engine import analyze
            seen.append(req)
            return await analyze(req)

        self.start("mock", scripted)
        await self.request("injected", 1)
        self.assertEqual(len(seen), 1)
        self.assertEqual(set(seen[0]), set(AnalyzeRequest.model_fields))

    async def test_early_event_is_revalidated_and_profile_snapshots_are_isolated(self):
        await self.event("early", 2, "independent")
        self.assertEqual(await self.header(), {})
        await self.request("early", 1, mode="auto")
        await self.request("early", 2, mode="auto", text="이 PPT 본문만 줄여줘.")
        self.assertEqual(await self.header(), {"goal": [1, 0, 0, 0]})
        rows = await self.service._in_db(self.service._store.profile)
        rows["goal"]["progress"] = 8
        await self.request("unrelated", 1, mode="auto")
        self.assertEqual(await self.header(), {"goal": [1, 0, 0, 0]})

"""Exercise the verification checkpoint with synthetic in-memory provider replies."""
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from engine.ghost_ai import provider
from engine.ghost_ai.verify import run_verification


KEY = "synthetic-placeholder"
FAILURE = "private-transport-details"
TIP = "합성 예시를 분리해 봐."
ANSWER = "def add(a, b): return a + b"


def reply(content, counts=None):
    envelope = {"choices": [{"message": {"content": content}, "finish_reason": "stop"}]}
    if counts is not None:
        envelope["usage"] = {"prompt_tokens": counts[0], "completion_tokens": counts[1]}
    return json.dumps(envelope).encode()


def health(counts=(30, 9)):
    return reply(json.dumps({
        "status": "tip", "skill": "context", "tip": TIP, "addition": None,
    }), counts)


class VerificationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.target = Path(self.enterContext(TemporaryDirectory())) / "verification.json"
        self.enterContext(patch.dict(os.environ, {"OPENAI_API_KEY": KEY}, clear=True))
        self.exchange = self.enterContext(patch.object(provider, "exchange"))
        for transport in ("HTTPSConnection", "HTTPConnection"):
            blocked = self.enterContext(patch.object(provider, transport))
            self.addCleanup(blocked.assert_not_called)

    async def verify(self, replies, *, limit, completed, failed):
        self.exchange.side_effect = replies
        result = await run_verification(self.target, limit=limit)
        self.assertEqual(self.exchange.call_count, len(replies))
        self.assertEqual(json.loads(self.target.read_text(encoding="utf-8")), result)
        self.assertEqual(result["state"], "failed" if failed else "complete")
        self.assertEqual(result["completed"], completed)
        if failed:
            self.assertIsInstance(result["error"], str)
            self.assertTrue(result["error"].strip())
        else:
            self.assertIsNone(result["error"])
        stored = json.dumps(result, ensure_ascii=False)
        for snippet in (KEY, FAILURE, TIP, "예시를 어떻게 지정", "def add", "mean_safe", "return a + b"):
            self.assertNotIn(snippet, stored)
        if completed:
            self.assertTrue(result["check"]["validated"])
            self.assertEqual(result["check"]["inputTokens"], 30)
            self.assertEqual(result["check"]["outputTokens"], 9)
            summary = result["summary"]
            self.assertNotIn("results", summary)
            self.assertEqual(summary["cases"], completed)
            self.assertEqual(summary["comparable"], 1)
            self.assertEqual(summary["pairedBaselineTokens"], 54)
            self.assertEqual(summary["pairedGhostTokens"], 51)
            self.assertEqual(summary["savedTokens"], 3)
        else:
            self.assertIsNone(result["summary"])

    async def test_health_permission_error_stops_before_benchmark(self):
        await self.verify([PermissionError(FAILURE)], limit=2, completed=0, failed=True)

    async def test_valid_tip_without_usage_stops_before_benchmark(self):
        await self.verify([health(counts=None)], limit=2, completed=0, failed=True)

    async def test_complete_pair_writes_only_sanitized_summary(self):
        await self.verify(
            [health(), reply(ANSWER, (45, 9)), reply(ANSWER, (42, 9))],
            limit=1, completed=1, failed=False,
        )

    async def test_five_domain_drill_accounts_for_retry_and_paid_coach(self):
        # Synthetic provider envelopes in the same order as the real five-task run.
        report = "축제 부스 방문 230명, 체험 참여 148명"
        research = "[가] 18분보다 [나] 12분이 짧다."
        ppt = "늘봄 우산 대여는 도서관에서, 반납은 정문에서"
        mail = "은하제 리허설은 수요일이나 목요일에 모이자."
        review = json.dumps(dict(status="suggest", skill="format", tip="비교가 쉬워져.",
                                 addition="각 출처의 관측값을 같은 단위로 나란히 적어줘."))
        responses = [health(), reply("미완성", (6, 2))]
        for item in (ANSWER, report, research, ppt, mail):
            if item == research:
                responses.append(reply(review, (20, 7)))
            responses.extend([reply(item, (10, 5)), reply(item, (10, 5))])
        self.exchange.side_effect = responses
        result = await run_verification(self.target, limit=5, remote_coach=True)
        self.assertEqual(result["state"], "complete")
        stats = result["summary"]
        self.assertEqual(stats["cases"], 5)
        self.assertEqual(set(stats["byDomain"]), {"ppt", "code", "report", "mail", "research"})
        self.assertEqual(stats["coachApiCalls"], 1)
        self.assertEqual(stats["coachTokens"], 27)
        self.assertEqual(stats["followupsAvoided"], 1)
        self.assertEqual(stats["baseline"]["firstPassPercent"], 80)
        self.assertEqual(stats["ghost"]["firstPassPercent"], 100)
        self.assertEqual(stats["comparable"], 5)
        self.assertEqual(stats["savedTokens"], 8 - 27)
        self.assertEqual(self.exchange.call_count, len(responses))
        saved = self.target.read_text(encoding="utf-8")
        for snippet in (KEY, "results", *[ANSWER, report, research, ppt, mail]):
            self.assertNotIn(snippet, saved)

    async def test_failed_second_task_preserves_first_pair(self):
        await self.verify(
            [health(), reply(ANSWER, (45, 9)), reply(ANSWER, (42, 9)), PermissionError(FAILURE)],
            limit=2, completed=1, failed=True,
        )

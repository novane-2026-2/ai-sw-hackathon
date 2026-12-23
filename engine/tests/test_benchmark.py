"""Paired measurement contract using synthetic drafts and in-memory completions."""
from copy import deepcopy
import json
import unittest

from engine.ghost_ai import benchmark as b


DRAFT = "엑셀 지출표 만들어줘"
COMPLETE = "ALPHA BETA GAMMA synthetic-complete"
PARTIAL = "ALPHA BETA synthetic-partial"


class BenchmarkTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.case = b.Case("unit01", DRAFT, None, ("ALPHA", "BETA", "GAMMA"))

    def check_report(self, report, comparable, saved):
        self.assertEqual(report["mode"], "paired")
        self.assertEqual(report["cases"], 1)
        self.assertEqual(report["comparable"], comparable)
        self.assertEqual(report["savedTokens"], saved)
        self.assertEqual(len(report["results"]), 1)
        row = report["results"][0]
        self.assertEqual(row["id"], self.case.id)
        self.assertIn("baseline", row)
        self.assertIn("ghost", row)
        encoded = json.dumps(report, ensure_ascii=False)
        for snippet in (DRAFT, "synthetic-complete", "synthetic-partial"):
            self.assertNotIn(snippet, encoded)

    def test_balanced_sampling_even_for_small_runs(self):
        cases = b.select_cases(50)
        self.assertEqual(set(cases), set(b.load_cases()))
        self.assertEqual(cases[0].id, "code01")
        for n in range(0, 50, 5):
            self.assertEqual({b._domain(case.id) for case in cases[n:n + 5]},
                             {"ppt", "mail", "report", "research", "code"})
        for invalid in (True, 0, -1, 51, "5"):
            with self.assertRaises(ValueError):
                b.select_cases(invalid)

    async def test_approved_benchmark_edits_are_stable(self):
        from engine.ghost_ai.engine import analyze
        for case in b.select_cases(50):
            draft, status = await b.preview(case)
            if status == "suggest":
                self.assertEqual((await analyze(b.sample(draft, "auto")))["status"], "pass", case.id)

    async def test_offline_reports_no_measured_savings(self):
        cases = b.load_cases()
        self.assertEqual(len(cases), 50)
        self.assertEqual(len({c.id for c in cases}), 50)
        for case in cases:
            self.assertTrue(case.draft.strip())
            self.assertIsInstance(case.required, tuple)
            self.assertEqual(len(case.required), 3)
            self.assertTrue(all(term.strip() for term in case.required))
        report = await b.run(cases)
        self.assertEqual(report["mode"], "offline")
        self.assertEqual(report["cases"], 50)
        self.assertEqual(report["comparable"], 0)
        self.assertEqual(len(report["byDomain"]), 5)
        for group in report["byDomain"].values():
            self.assertEqual(group["cases"], 10)
            self.assertIsNone(group["savedTokens"])
            self.assertNotIn("results", group)
            self.assertNotIn("baseline", group)
        self.assertIsNone(b._arm([])["firstPassPercent"])
        self.assertEqual(b._timing([50] + list(range(19))), {"mean": 11.05, "p95": 18})
        self.assertIsNone(report["savedTokens"])
        encoded = json.dumps(report, ensure_ascii=False)
        for case in cases:
            self.assertNotIn(case.draft, encoded)

    async def test_both_succeed_first_try_and_extra_cost_is_visible(self):
        prompts = []

        async def generate(messages):
            prompt = messages[-1]["content"]
            prompts.append(prompt)
            return COMPLETE, (10, 5) if prompt == DRAFT else (17, 6)

        report = await b.run([self.case], generate)
        self.assertEqual(len(prompts), 2)
        self.assertEqual(prompts.count(DRAFT), 1)
        self.check_report(report, 1, -8)

    async def test_retry_retains_original_history_and_both_turns_count(self):
        calls = []

        async def generate(messages):
            calls.append(deepcopy(messages))
            if any(m["role"] == "assistant" for m in messages):
                return COMPLETE, (50, 8)
            if messages[-1]["content"] == DRAFT:
                return PARTIAL, (10, 4)
            return COMPLETE, (20, 6)

        report = await b.run([self.case], generate)
        self.assertEqual(len(calls), 3)
        self.assertEqual(report["followupsAvoided"], 1)
        self.assertEqual(report["baseline"]["firstPassPercent"], 0)
        self.assertEqual(report["baseline"]["generationCalls"], 2)
        self.assertEqual(report["baseline"]["allTokens"], 72)
        self.assertEqual(report["ghost"]["firstPassPercent"], 100)
        self.assertEqual(report["byDomain"]["unit"]["savedTokens"], 46)
        retry, = [c for c in calls if any(m["role"] == "assistant" for m in c)]
        self.assertEqual([m["role"] for m in retry[-3:]], ["user", "assistant", "user"])
        self.assertEqual(retry[-3]["content"], DRAFT)
        self.assertEqual(retry[-2]["content"], PARTIAL)
        self.assertIn("GAMMA", retry[-1]["content"])
        self.check_report(report, 1, (10 + 4 + 50 + 8) - (20 + 6))

    async def test_missing_measurement_on_either_turn_excludes_entire_pair(self):
        for turn in (0, 1):
            with self.subTest(turn=turn):
                async def generate(messages):
                    if messages[-1]["content"] != DRAFT and not any(
                            m["role"] == "assistant" for m in messages):
                        return COMPLETE, (25, 7)
                    retry = any(m["role"] == "assistant" for m in messages)
                    return (COMPLETE if retry else PARTIAL), (None if retry == turn else (10, 5))

                self.check_report(await b.run([self.case], generate), 0, None)

    async def test_one_retry_max_and_no_savings_for_failed_quality_check(self):
        calls = []

        async def generate(messages):
            calls.append(len(messages))
            return PARTIAL, (10, 3)

        self.check_report(await b.run([self.case], generate), 0, None)
        self.assertEqual(len(calls), 4)

    async def test_transport_failure_is_not_a_zero_cost_response(self):
        async def generate(messages):
            return None if messages[-1]["content"] == DRAFT else (COMPLETE, (20, 6))

        self.check_report(await b.run([self.case], generate), 0, None)

    async def test_controls_do_not_count_as_savings_and_echoes_fail(self):
        task = b.Case("unit02", "산책할 때 듣는 잔잔한 음악", None, self.case.required)
        replies = iter([(COMPLETE, (100, 20)), (COMPLETE, (10, 15))])

        async def generate(messages):
            return next(replies)

        report = await b.run([task], generate)
        self.assertEqual(report["controlPairs"], 1)
        self.assertEqual(report["controlDeltaTokens"], 95)
        self.assertIsNone(report["savedPercent"])

        async def echo(messages):
            return messages[1]["content"] + COMPLETE, (21, 26)

        self.check_report(await b.run([self.case], echo), 0, None)

    async def test_charge_discarded_coaching_and_exclude_unknown_costs(self):
        task = b.Case("unit03", "산책할 때 듣는 잔잔한 음악", None, self.case.required)

        async def generate(messages):
            return COMPLETE, (20, 5)

        for counts in ((18, 9), None):
            async def rejected_coach(*args):
                return {"bad": True}, "dummy", counts

            report = await b.run([task], generate, coach=rejected_coach)
            self.assertEqual(report["coachApiCalls"], 1)
            self.assertEqual(report["savedTokens"], -27 if counts else None)
            self.assertEqual(report["pairedGhostTokens"], 52 if counts else None)
            self.assertEqual(report["coachTokens"], 27 if counts else None)
            self.assertEqual(report["ghost"]["allTokens"], 52 if counts else None)
            self.assertEqual(report["controlPairs"], 0)

        with self.assertRaises(ValueError):
            await b.run([task], coach=rejected_coach)

import asyncio
from collections import Counter
import json
import re
import unittest
from unittest.mock import patch

from engine.ghost_ai import oneway_eval as bench
from engine.ghost_ai import skill_edits


class RoutingBenchmarkTests(unittest.TestCase):
    def test_corpus_is_balanced_stable_and_not_numeric_clones(self):
        rows = list(bench.cases())
        self.assertEqual(rows, list(bench.cases()))
        self.assertEqual(len(rows), 1000)
        self.assertEqual(len({r["id"] for r in rows}), len(rows))
        self.assertEqual(len({re.sub(r"\d+", "", r["text"]) for r in rows}), len(rows))
        groups = Counter(r["group"] for r in rows)
        self.assertEqual(len(groups), 10)
        self.assertEqual(set(groups.values()), {100})
        self.assertEqual(set(groups), {r["group"] for r in rows[:10]})
        for case in rows:
            self.assertTrue(all(part in case["text"] for part in case["keep"]))
            self.assertEqual(case["group"] == "protection", bool(case["forbid"]))
        self.assertEqual(len(set(bench.CANONICAL)), 10)

    def test_literal_and_contradiction_probes_are_distinct(self):
        case = next(c for c in bench.cases() if c["group"] == "protection")
        self.assertFalse(bench.edit_checks(case, None))
        ok = bench.edit_checks(case, case["text"] + " 본문을 짧게 써줘.")
        self.assertEqual(ok["guardedEdits"], 1)
        self.assertEqual(ok["oppositeDirectives"], 0)
        conflict = bench.edit_checks(case, case["text"] + " 수치와 출처는 그대로 남겨줘.")
        self.assertEqual(conflict["missingLiterals"], 0)
        self.assertEqual(conflict["oppositeDirectives"], 1)
        self.assertEqual(bench.edit_checks(case, "내용을 줄여줘.")["missingLiterals"], 1)

    def test_selected_and_missing_choices_are_accounted_for(self):
        case = next(bench.cases())
        requests = []

        def router(request, result):
            requests.append(request)
            return {} if result["status"] == "suggest" else None

        rows = [case, dict(case, choice="unavailable")]
        with patch("engine.ghost_ai.provider.complete", side_effect=AssertionError("network")):
            report = asyncio.run(bench.run(rows, router=router))
        self.assertTrue(all(r["mode"] == "review" and not r["remoteAllowed"] for r in requests))
        self.assertEqual([r["choiceId"] for r in requests], [None, "body", None])
        self.assertEqual(len({r["requestId"] for r in requests}), 3)
        self.assertEqual(requests[0]["draftId"], requests[1]["draftId"])
        stats = report["overall"]
        self.assertEqual(stats["plannedModelCalls"], 1)
        self.assertEqual(stats["plannedModelTasks"], 1)
        self.assertEqual(stats["localOnly"], 1)
        self.assertEqual(stats["unresolved"], 1)
        self.assertEqual(stats["edits"], 1)
        self.assertEqual(report["modelCalls"], 0)
        self.assertIsNone(report["quality"])
        self.assertIsNone(report["tokens"])
        self.assertNotIn(case["text"], json.dumps(report, ensure_ascii=False))

    def test_flags_extra_model_use_even_when_followup_stays_local(self):
        first = next(bench.cases())
        report = asyncio.run(bench.run([first], router=lambda req, res: {} if not req["choiceId"] else None))
        self.assertEqual(report["overall"]["routedClarifications"], 1)
        self.assertEqual(report["overall"]["multiCallTasks"], 0)
        report = asyncio.run(bench.run([first], router=lambda req, res: {}))
        self.assertEqual(report["overall"]["multiCallTasks"], 1)
        self.assertEqual(report["overall"]["plannedModelCalls"], 2)
        self.assertEqual(report["overall"]["plannedModelTasks"], 1)

    def test_empty_suite_is_not_a_success(self):
        with self.assertRaises(ValueError):
            asyncio.run(bench.run([], router=lambda *_: None))

    def test_summary_of_shop_finances_does_not_request_software_incident_stats(self):
        task = "학교 매점 월별 방문 기록과 운영비를 묶어서 통계 요약해줘."
        lesson = next(x for x in skill_edits.load()[0] if x.slug == "sentry-skill")
        self.assertFalse(skill_edits.supported(task, lesson, {lesson.slug: 10}))
        for draft in lesson.drafts:
            self.assertTrue(skill_edits.supported(draft, lesson, {lesson.slug: 10}))
        response = asyncio.run(bench.analyze(bench.sample(task)))
        self.assertNotIn("오류 발생 횟수", response["rewrite"] or "")

    def test_actual_router_keeps_clarification_local_and_combines_selected_skills(self):
        rows = [case for case in bench.cases() if case["id"] in {"ppt-01-01", "compound-01-01"}]
        stats = asyncio.run(bench.run(rows))["overall"]
        self.assertEqual(stats["routedClarifications"], 0)
        self.assertEqual(stats["multiCallTasks"], 0)
        self.assertEqual(stats["withMultipleSkills"], 1)
        self.assertEqual(stats["plannedModelTasks"], 1)

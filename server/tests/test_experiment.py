import contextlib
import csv
import io
import json
import unittest
from unittest import mock

from pydantic import ValidationError

from server import experiment
from server.experiment import Run, TaskFile, compare, run_all, write_report
from server.tests.support import TempDirCase, answer

TASKS = TaskFile.model_validate({
    "schemaVersion": 1,
    "tasks": [{
        "id": "사내-비밀-과제", "prompt": "이 PPT 좀 줄여줘.", "ghostChoiceId": "body",
        "checks": [{"kind": "contains", "value": "출처"}, {"kind": "maxChars", "value": 20}],
        "followUps": ["출처는 남겨줘."],
    }],
}).tasks


def run(arm="baseline", **changes) -> Run:
    values = {
        "taskId": "t", "trial": 1, "arm": arm, "model": "m", "dataKind": "measured", "passed": True, "qualityScore": 1.0,
        "durationMs": 100, "retries": 1, "inputTokens": 60, "outputTokens": 40, "coachTokens": 0,
    }
    return Run.model_validate(values | changes)


async def coach(request):
    if request["choiceId"] is None:
        choices = [{"id": "body", "label": "본문"}, {"id": "time", "label": "시간"}]
        return answer(request, status="clarify", question="무엇을?", choices=choices, tip="팁")
    return answer(request, status="suggest", suggestionId="s", rewrite="출처를 남기고 줄여줘.", tip="팁")


class CompareTest(TempDirCase):
    def metrics(self, *runs):
        return compare(runs)["groups"][0]["metrics"]

    def test_coach_tokens_are_added(self):
        tokens = self.metrics(run(), run("ghost", inputTokens=30, outputTokens=20, coachTokens=25))["totalTokens"]
        self.assertEqual((tokens["ghostMean"], tokens["changePercent"]), (75, -25.0))
        self.assertRaises(ValidationError, run, coachTokens=5)

    def test_zero_and_missing_values_are_not_computed(self):
        metrics = self.metrics(run(retries=0, durationMs=None), run("ghost", coachTokens=None))
        self.assertEqual((metrics["retries"]["changePercent"], metrics["retries"]["reason"]), (None, "zero-baseline"))
        for name in ("durationMs", "totalTokens"):
            self.assertEqual((metrics[name]["changePercent"], metrics[name]["reason"]), (None, "missing-values"))

    def test_kinds_and_models_are_not_mixed_and_pairs_are_required(self):
        report = compare([
            run(), run("ghost", passed=False), run(taskId="alone"),
            run(dataKind="synthetic"), run("ghost", dataKind="synthetic"), run(model="other"),
        ])
        found = {(g["dataKind"], g["model"]): g for g in report["groups"]}
        self.assertEqual(set(found), {("measured", "m"), ("synthetic", "m"), ("measured", "other")})
        main = found["measured", "m"]
        self.assertEqual((main["pairs"], main["unpairedRuns"], main["successRateDropped"]), (1, 1, True))
        self.assertEqual(main["quality"]["ghost"]["sampleSize"], 1)
        self.assertEqual(found["measured", "other"]["metrics"]["retries"]["reason"], "missing-values")

    def test_export_is_anonymous_and_safe(self):
        write_report(compare([run(taskId="비밀", model="=1+1"), run("ghost", taskId="비밀", model="=1+1")]), self.folder)
        for file in self.folder.iterdir():
            self.assertNotIn("비밀", file.read_text("utf-8-sig"))
        with (self.folder / "runs.csv").open(encoding="utf-8-sig", newline="") as file:
            self.assertEqual({row["model"] for row in csv.DictReader(file)}, {"'=1+1"})


class MeasureTest(TempDirCase):
    def test_both_arms_run_the_same_task(self):
        sent = []

        def send(messages):
            sent.append([m["content"] for m in messages])
            return ("출처 포함" if "출처" in messages[-1]["content"] else "짧은 답"), 10, 5

        baseline, ghost = run_all(TASKS, 1, "m", send, coach)
        self.assertEqual((baseline.retries, baseline.passed, baseline.totalTokens), (1, True, 30))
        self.assertEqual((ghost.retries, ghost.passed, ghost.totalTokens), (0, True, 15))
        self.assertEqual(sent[-1], ["출처를 남기고 줄여줘."])

    def test_missing_usage_and_failed_quality_are_kept(self):
        baseline = run_all(TASKS, 1, "m", lambda messages: ("모자란 답", None, 5), coach)[0]
        self.assertEqual((baseline.passed, baseline.qualityScore, baseline.retries), (False, 0.5, 1))
        self.assertEqual((baseline.inputTokens, baseline.outputTokens, baseline.totalTokens), (None, 10, None))

    def test_mock_engine_cannot_be_measured(self):
        from server.ghost_api.mock_engine import analyze

        self.assertRaises(experiment.ExperimentError, run_all, TASKS, 1, "m", lambda m: ("x", 1, 1), analyze)

    def test_commands(self):
        runs, out = self.folder / "runs.json", self.folder / "out"
        self.assertEqual(experiment.main(["sample", "--out", str(runs)]), 0)
        self.assertEqual(experiment.main(["compare", "--runs", str(runs), "--out-dir", str(out)]), 0)
        report = json.loads((out / "report.json").read_text("utf-8"))
        self.assertEqual([g["dataKind"] for g in report["groups"]], ["synthetic"])
        with mock.patch("urllib.request.build_opener", side_effect=AssertionError), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(experiment.main(["run", "--tasks", "x", "--out", str(runs)]), 1)
        self.assertRaises(experiment.ExperimentError, experiment.openai_sender, "http://example.com", "m", "k")


if __name__ == "__main__":
    unittest.main()

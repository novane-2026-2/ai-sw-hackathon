"""기본 방식(baseline)과 GHOST 방식을 같은 과제, 같은 본 모델로 비교하는 실험 도구.

python -m server.experiment sample --out runs.json                합성 샘플 기록 생성
python -m server.experiment run --tasks tasks.json --out runs.json --allow-network
python -m server.experiment compare --runs runs.json --out-dir experiment-output

일반 앱의 통계 DB를 읽거나 쓰지 않는다. 기록과 결과에는 프롬프트와 답변을 넣지 않는다.
"""

import argparse
import asyncio
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import defaultdict
from collections.abc import Awaitable, Callable, Sequence
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from server.ghost_api.models import Analysis, NonBlank

Count = Annotated[int, Field(ge=0)]
Send = Callable[[list[dict]], tuple[str, int | None, int | None]]
METRICS = ("durationMs", "retries", "totalTokens")


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Run(Record):
    taskId: NonBlank
    trial: Annotated[int, Field(ge=1)]
    arm: Literal["baseline", "ghost"]
    model: NonBlank
    dataKind: Literal["measured", "estimated", "synthetic"]
    passed: bool | None  # 품질 기준을 모두 통과했는지
    qualityScore: Annotated[float, Field(ge=0, le=1)] | None  # 통과한 기준의 비율
    durationMs: Count | None
    retries: Count | None
    inputTokens: Count | None
    outputTokens: Count | None
    coachTokens: Count | None  # GHOST 분석에 쓴 입력+출력 토큰

    @model_validator(mode="after")
    def _rules(self) -> "Run":
        if self.arm == "baseline" and self.coachTokens != 0:
            raise ValueError("baseline coachTokens must be 0")
        return self

    @property
    def totalTokens(self) -> int | None:
        parts = (self.inputTokens, self.outputTokens, self.coachTokens)
        return None if None in parts else sum(parts)


class RunFile(Record):
    schemaVersion: Literal[1]
    runs: list[Run]

    @model_validator(mode="after")
    def _rules(self) -> "RunFile":
        keys = [(r.dataKind, r.model, r.taskId, r.trial, r.arm) for r in self.runs]
        if len(set(keys)) != len(keys):
            raise ValueError("duplicate run")
        return self


class Check(Record):
    kind: Literal["contains", "notContains", "maxChars", "minChars"]
    value: str | int

    @model_validator(mode="after")
    def _rules(self) -> "Check":
        if isinstance(self.value, int) != self.kind.endswith("Chars") or self.value == "":
            raise ValueError("check value does not match kind")
        return self

    def passes(self, answer: str) -> bool:
        if self.kind == "contains":
            return self.value in answer
        if self.kind == "notContains":
            return self.value not in answer
        return len(answer) <= self.value if self.kind == "maxChars" else len(answer) >= self.value


class Task(Record):
    id: NonBlank
    prompt: NonBlank
    ghostChoiceId: NonBlank | None  # GHOST가 질문하면 고를 선택지
    checks: Annotated[list[Check], Field(min_length=1)]
    followUps: list[NonBlank]  # 기준을 통과하지 못할 때 차례로 보낼 재요청. 두 방식에 똑같이 쓴다


class TaskFile(Record):
    schemaVersion: Literal[1]
    tasks: Annotated[list[Task], Field(min_length=1)]


# --- 비교 ---


def _mean(values: Sequence[float | None]) -> float | None:
    """빈 표본이나 빠진 값이 하나라도 있으면 계산하지 않는다."""
    return None if not values or None in values else round(sum(values) / len(values), 4)


def _change(baseline: Sequence[int | None], ghost: Sequence[int | None]) -> dict:
    result = {"baselineMean": _mean(baseline), "ghostMean": _mean(ghost), "changePercent": None, "reason": None}
    if result["baselineMean"] is None or result["ghostMean"] is None:
        result["reason"] = "missing-values"
    elif sum(baseline) == 0:
        result["reason"] = "zero-baseline"
    else:
        result["changePercent"] = round((sum(ghost) - sum(baseline)) / sum(baseline) * 100, 2)
    return result


def _quality(runs: Sequence[Run]) -> dict:
    return {
        "sampleSize": len(runs),
        "passedCount": sum(run.passed is True for run in runs),
        "successRate": _mean([None if run.passed is None else float(run.passed) for run in runs]),
        "meanQualityScore": _mean([run.qualityScore for run in runs]),
    }


def compare(runs: Sequence[Run]) -> dict:
    """같은 과제·회차·본 모델에서 두 방식이 모두 있는 짝만 비교한다. 자료 종류는 섞지 않는다."""
    groups: dict[tuple[str, str], dict[tuple[str, int], dict[str, Run]]] = defaultdict(lambda: defaultdict(dict))
    for run in runs:
        groups[run.dataKind, run.model][run.taskId, run.trial][run.arm] = run
    task_names: dict[str, str] = {}
    report = []
    for (data_kind, model), cells in sorted(groups.items()):
        pairs = [(key, cell) for key, cell in sorted(cells.items()) if len(cell) == 2]
        baseline = [cell["baseline"] for _, cell in pairs]
        ghost = [cell["ghost"] for _, cell in pairs]
        quality = {"baseline": _quality(baseline), "ghost": _quality(ghost)}
        rates = [quality[arm]["successRate"] for arm in ("baseline", "ghost")]
        details = []
        for (task_id, trial), cell in pairs:
            name = task_names.setdefault(task_id, f"task-{len(task_names) + 1}")
            for arm in ("baseline", "ghost"):
                run = cell[arm]
                details.append({
                    "task": name, "trial": trial, "arm": arm, "passed": run.passed, "qualityScore": run.qualityScore,
                    "durationMs": run.durationMs, "retries": run.retries, "inputTokens": run.inputTokens,
                    "outputTokens": run.outputTokens, "coachTokens": run.coachTokens, "totalTokens": run.totalTokens,
                })
        report.append({
            "dataKind": data_kind,
            "model": model,
            "pairs": len(pairs),
            "distinctTasks": len({task_id for (task_id, _), _ in pairs}),
            "unpairedRuns": sum(len(cell) == 1 for cell in cells.values()),
            "quality": quality,
            "successRateDropped": None if None in rates else rates[1] < rates[0],
            "metrics": {
                name: _change([getattr(r, name) for r in baseline], [getattr(r, name) for r in ghost])
                for name in METRICS
            },
            "runs": details,
        })
    return {"schemaVersion": 1, "powerAndCost": "not-measured", "groups": report}


def _cell(value: object) -> object:
    """표 계산 프로그램이 수식으로 해석할 문자열을 막는다."""
    return f"'{value}" if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")) else value


def write_report(report: dict, folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", "utf-8")

    def table(name: str, rows: list[dict]) -> None:
        with (folder / name).open("w", encoding="utf-8-sig", newline="") as file:
            if rows:
                writer = csv.DictWriter(file, fieldnames=list(rows[0]))
                writer.writeheader()
                writer.writerows({key: _cell(value) for key, value in row.items()} for row in rows)

    table("summary.csv", [
        {
            "dataKind": group["dataKind"], "model": group["model"], "metric": metric, "pairs": group["pairs"],
            **values,
            **{
                f"{arm}{key[0].upper()}{key[1:]}": group["quality"][arm][key]
                for arm in ("baseline", "ghost") for key in ("successRate", "meanQualityScore")
            },
            "successRateDropped": group["successRateDropped"],
        }
        for group in report["groups"] for metric, values in group["metrics"].items()
    ])
    table("runs.csv", [
        {"dataKind": group["dataKind"], "model": group["model"], **run}
        for group in report["groups"] for run in group["runs"]
    ])


# --- 실측 ---


class ExperimentError(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # 다른 주소로 키가 넘어가지 않게 한다


def openai_sender(base_url: str, model: str, key: str) -> Send:
    url = urllib.parse.urlsplit(base_url)
    if url.scheme != "https" and url.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise ExperimentError("GHOST_EXPERIMENT_BASE_URL 은 https 주소여야 합니다.")
    opener = urllib.request.build_opener(_NoRedirect)

    def send(messages: list[dict]) -> tuple[str, int | None, int | None]:
        request = urllib.request.Request(
            base_url.rstrip("/") + "/chat/completions",
            json.dumps({"model": model, "messages": messages}).encode(),
            {"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        )
        try:
            with opener.open(request, timeout=120) as response:
                body = json.loads(response.read())
            answer = body["choices"][0]["message"]["content"]
            usage = body.get("usage") or {}
            tokens = usage.get("prompt_tokens"), usage.get("completion_tokens")
            if not isinstance(answer, str) or not all(value is None or type(value) is int for value in tokens):
                raise TypeError
        except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
            detail = f" {error.code}" if isinstance(error, urllib.error.HTTPError) else ""
            raise ExperimentError(f"본 모델 호출 실패: {type(error).__name__}{detail}") from None
        return answer, *tokens

    return send


def _add(total: int | None, value: int | None) -> int | None:
    return None if total is None or value is None else total + value


async def _coach(task: Task, analyze: Callable[[dict], Awaitable[dict]]) -> str:
    """로컬 분석만 쓴다(remoteAllowed=false). 따라서 코칭에 든 LLM 토큰은 0이다."""
    choice = None
    for _ in range(2):
        request = {
            "requestId": uuid.uuid4().hex, "draftId": "experiment", "revision": 1, "platform": "other",
            "source": "manual", "text": task.prompt, "context": "", "mode": "review", "choiceId": choice,
            "level": 1, "remoteAllowed": False,
        }
        analysis = Analysis.model_validate(await analyze(request))
        if analysis.usage.engine != "local":
            raise ExperimentError("실측에는 실제 로컬 엔진만 쓸 수 있습니다.")
        if analysis.status == "suggest":
            return analysis.rewrite
        if analysis.status != "clarify" or choice is not None:
            break
        if task.ghostChoiceId not in {item.id for item in analysis.choices}:
            raise ExperimentError("ghostChoiceId가 GHOST가 제시한 선택지에 없습니다.")
        choice = task.ghostChoiceId
    return task.prompt


def run_task(task: Task, trial: int, arm: str, model: str, send: Send, analyze) -> Run:
    """시간에는 GHOST 분석과 모델 응답이 들어가고, 사람이 읽고 고르는 시간은 들어가지 않는다."""
    started = time.monotonic()
    prompt = asyncio.run(_coach(task, analyze)) if arm == "ghost" else task.prompt
    messages: list[dict] = []
    tokens_in: int | None = 0
    tokens_out: int | None = 0
    retries = 0
    for turn, text in enumerate([prompt, *task.followUps]):
        retries = turn
        messages.append({"role": "user", "content": text})
        answer, used_in, used_out = send(messages)
        messages.append({"role": "assistant", "content": answer})
        tokens_in, tokens_out = _add(tokens_in, used_in), _add(tokens_out, used_out)
        results = [check.passes(answer) for check in task.checks]
        if all(results):
            break
    return Run(
        taskId=task.id, trial=trial, arm=arm, model=model, dataKind="measured", passed=all(results),
        qualityScore=sum(results) / len(results), durationMs=round((time.monotonic() - started) * 1000),
        retries=retries, inputTokens=tokens_in, outputTokens=tokens_out, coachTokens=0,
    )


def run_all(tasks: Sequence[Task], trials: int, model: str, send: Send, analyze) -> list[Run]:
    runs = []
    for trial in range(1, trials + 1):
        # 순서가 한쪽에만 유리하지 않도록 회차마다 먼저 실행하는 방식을 바꾼다
        arms = ("baseline", "ghost") if trial % 2 else ("ghost", "baseline")
        for task in tasks:
            runs += [run_task(task, trial, arm, model, send, analyze) for arm in arms]
    return runs


# --- 명령 ---


def sample_runs() -> list[Run]:
    """도구 사용법을 보여 주기 위한 가짜 수치. 성과 근거로 쓸 수 없다."""
    rows = [
        ("ppt", "baseline", True, 1.0, 42_000, 2, 900, 1_500), ("ppt", "ghost", True, 1.0, 25_000, 0, 350, 700),
        ("mail", "baseline", True, 1.0, 18_000, 1, 400, 600), ("mail", "ghost", True, 1.0, 19_000, 1, 420, 610),
        ("code", "baseline", False, 0.5, 60_000, 3, 2_000, 2_600), ("code", "ghost", True, 1.0, 41_000, 1, 1_100, 1_500),
    ]
    return [
        Run(
            taskId=task, trial=1, arm=arm, model="synthetic-model", dataKind="synthetic", passed=passed,
            qualityScore=score, durationMs=duration, retries=retries, inputTokens=tokens_in,
            outputTokens=tokens_out, coachTokens=0,
        )
        for task, arm, passed, score, duration, retries, tokens_in, tokens_out in rows
    ]


def _save_runs(runs: list[Run], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(RunFile(schemaVersion=1, runs=runs).model_dump_json(indent=2) + "\n", "utf-8")


def _load(path: Path, model: type[BaseModel]):
    try:
        return model.model_validate_json(path.read_bytes())
    except OSError as error:
        raise ExperimentError(f"파일을 읽을 수 없습니다: {type(error).__name__}") from None
    except ValidationError as error:
        places = sorted({".".join(map(str, item["loc"])) or item["msg"] for item in error.errors()})
        raise ExperimentError("형식이 맞지 않는 항목: " + ", ".join(places[:10])) from None


def _measure(options: argparse.Namespace) -> None:
    if not options.allow_network:
        raise ExperimentError("run은 과제 문장을 외부 API로 보냅니다. 동의하면 --allow-network를 붙이세요.")
    names = ("GHOST_EXPERIMENT_BASE_URL", "GHOST_EXPERIMENT_MODEL", "GHOST_EXPERIMENT_API_KEY")
    base_url, model, key = (os.environ.get(name, "") for name in names)
    if not (base_url and model and key):
        raise ExperimentError("환경변수가 필요합니다: " + ", ".join(names))
    try:
        from engine.ghost_ai.engine import analyze
    except ImportError:
        raise ExperimentError("실제 엔진(engine.ghost_ai.engine)을 불러올 수 없습니다.") from None
    tasks = _load(options.tasks, TaskFile).tasks
    _save_runs(run_all(tasks, options.trials, model, openai_sender(base_url, model, key), analyze), options.out)


def _positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("1 이상이어야 합니다")
    return number


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m server.experiment")
    commands = parser.add_subparsers(dest="command", required=True)
    sample = commands.add_parser("sample", help="합성 샘플 기록 생성")
    sample.add_argument("--out", type=Path, required=True)
    run = commands.add_parser("run", help="본 모델 API로 실측")
    run.add_argument("--tasks", type=Path, required=True)
    run.add_argument("--trials", type=_positive, default=1)
    run.add_argument("--out", type=Path, required=True)
    run.add_argument("--allow-network", action="store_true")
    comparison = commands.add_parser("compare", help="두 방식 비교 결과를 JSON/CSV로 저장")
    comparison.add_argument("--runs", type=Path, required=True)
    comparison.add_argument("--out-dir", type=Path, required=True)
    options = parser.parse_args(argv)
    try:
        if options.command == "sample":
            _save_runs(sample_runs(), options.out)
        elif options.command == "run":
            _measure(options)
        else:
            write_report(compare(_load(options.runs, RunFile).runs), options.out_dir)
    except ExperimentError as error:
        print(f"오류: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

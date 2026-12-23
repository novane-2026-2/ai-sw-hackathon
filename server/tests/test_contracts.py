import json
import re
import unittest
from pathlib import Path
from typing import Literal, get_args, get_origin

from pydantic import TypeAdapter, ValidationError

from server.ghost_api import models
from server.ghost_api.export_contracts import SCHEMA_PATH, render
from server.ghost_api.models import MAX_CONTEXT, MAX_TEXT, PUBLIC_TYPES, AnalyzeRequest
from server.tests.support import REQUEST

try:
    import jsonschema
except ImportError:
    jsonschema = None

CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"
FIXTURES = json.loads((CONTRACTS / "fixtures.json").read_text("utf-8"))


def samples():
    """(타입, 이름, 값, 유효 여부)"""
    for case in FIXTURES["http"]:
        if case["requestType"]:
            yield case["requestType"], case["name"], case["request"], case["name"] != "bad-request"
        yield case["responseType"], case["name"], case["response"], True
    for valid in (True, False):
        for case in FIXTURES["valid" if valid else "invalid"]:
            yield case["type"], case["name"], case["value"], valid


def ts_types() -> dict[str, str]:
    source = (CONTRACTS / "ghost.ts").read_text("utf-8")
    return {
        name: body.strip()
        for name, body in re.findall(r"^export type (\w+) =\s+(.*?)(?=^export |^declare |\Z)", source, re.S | re.M)
    }


def ts_fields(body: str) -> dict[str, str]:
    """바깥 중괄호 바로 안쪽의 필드만 읽는다."""
    inner = body[body.index("{") + 1 : body.rindex("}")]
    parts, depth, start = [], 0, 0
    for index, char in enumerate(inner):
        depth += (char == "{") - (char == "}")
        if char in ";\n" and depth == 0:
            parts.append(inner[start:index])
            start = index + 1
    parts.append(inner[start:])
    return dict(part.strip().split(":", 1) for part in parts if part.strip())


def literals(text: str) -> set[str]:
    return set(re.findall(r"'([^']+)'", text))


class TypeScriptTest(unittest.TestCase):
    def test_object_fields_and_nulls_match_models(self):
        types = ts_types()
        ref = ts_fields(types["Ref"])
        for name in ("Ref", "AnalyzeRequest", "Usage", "Analysis", "GhostEvent", "Stats", "Failure", "Settings", "Draft", "Snapshot"):
            with self.subTest(name):
                fields = ts_fields(types[name])
                if types[name].startswith("Ref &"):
                    fields = ref | fields
                model = PUBLIC_TYPES[name].model_fields
                self.assertEqual(set(fields), set(model))
                for field, ts in fields.items():
                    self.assertTrue(model[field].is_required(), field)
                    self.assertEqual("|null" in ts, type(None) in get_args(model[field].annotation), field)
                    if get_origin(model[field].annotation) is Literal and "'" in ts:
                        self.assertEqual(literals(ts), set(get_args(model[field].annotation)), field)

    def test_named_enums_match(self):
        types = ts_types()
        for name in ("Platform", "Source", "Skill", "Panel"):
            self.assertEqual(literals(types[name]), set(get_args(PUBLIC_TYPES[name])), name)

    def test_command_types_match(self):
        source = ts_types()["Command"]
        in_ts = {value for part in re.findall(r"type:((?:'[^']+'\|?)+)", source) for value in literals(part)}
        union = get_args(models.Command)[0]
        in_models = {value for model in get_args(union) for value in get_args(model.model_fields["type"].annotation)}
        self.assertEqual(in_ts, in_models)


class SchemaTest(unittest.TestCase):
    def test_schema_file_is_current(self):
        self.assertEqual(SCHEMA_PATH.read_text("utf-8"), render())

    def test_fixtures_against_models(self):
        for type_name, name, value, valid in samples():
            with self.subTest(type=type_name, name=name):
                adapter = TypeAdapter(PUBLIC_TYPES[type_name])
                raw = json.dumps(value)
                if valid:
                    self.assertEqual(json.loads(adapter.dump_json(adapter.validate_json(raw))), value)
                else:
                    self.assertRaises(ValidationError, adapter.validate_json, raw)

    @unittest.skipIf(jsonschema is None, "server/requirements-dev.txt 필요")
    def test_fixtures_against_json_schema(self):
        schema = json.loads(SCHEMA_PATH.read_text("utf-8"))
        # 두 필드 이상을 비교하는 규칙은 JSON Schema로 표현하지 않는다(contracts/README.md)
        model_only = {"clarify-duplicate-choice-id", "analysis-of-old-revision", "ocr-can-apply"}
        for type_name, name, value, valid in samples():
            if name in model_only:
                continue
            with self.subTest(type=type_name, name=name):
                validator = jsonschema.Draft202012Validator({**schema, "$ref": f"#/$defs/{type_name}"})
                self.assertEqual(validator.is_valid(value), valid)

    def test_lengths_count_code_points(self):
        ok = {**REQUEST, "text": "😀" * MAX_TEXT, "context": "한" * MAX_CONTEXT}
        self.assertEqual(AnalyzeRequest.model_validate(ok).text, ok["text"])
        for change in ({"text": "가" * (MAX_TEXT + 1)}, {"context": "가" * (MAX_CONTEXT + 1)}):
            self.assertRaises(ValidationError, AnalyzeRequest.model_validate, {**REQUEST, **change})


if __name__ == "__main__":
    unittest.main()

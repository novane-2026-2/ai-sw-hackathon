"""Pydantic 모델에서 contracts/schema.json 을 만든다. --check 는 파일이 최신인지만 확인한다."""

import json
import sys
from pathlib import Path

from pydantic import TypeAdapter

from server.ghost_api import VERSION
from server.ghost_api.models import PUBLIC_TYPES

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "contracts" / "schema.json"


def build_schema() -> dict:
    inputs = [(name, "validation", TypeAdapter(tp)) for name, tp in PUBLIC_TYPES.items()]
    schemas, shared = TypeAdapter.json_schemas(inputs, ref_template="#/$defs/{model}")
    defs = dict(shared.get("$defs", {}))
    for name in PUBLIC_TYPES:
        defs.setdefault(name, schemas[(name, "validation")])
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "GHOST contracts",
        "version": VERSION,
        "$defs": dict(sorted(defs.items())),
    }


def render() -> str:
    return json.dumps(build_schema(), ensure_ascii=False, indent=2) + "\n"


def main() -> int:
    if "--check" in sys.argv[1:]:
        if SCHEMA_PATH.read_text("utf-8") == render():
            return 0
        print("contracts/schema.json 이 모델과 다릅니다. python -m server.ghost_api.export_contracts 를 실행하세요.", file=sys.stderr)
        return 1
    SCHEMA_PATH.write_text(render(), "utf-8", newline="\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""contracts/ghost.ts 와 같은 이름·필드의 Pydantic 모델. 필드 순서와 이름은 규격 v1.0.0을 따른다."""

from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

MAX_TEXT = 16_000
MAX_CONTEXT = 2_000
MAX_ID = 200
MAX_SAFE_INTEGER = 2**53 - 1  # JavaScript number가 정확히 표현하는 상한

Platform = Literal["chatgpt", "claude", "gemini", "grok", "perplexity", "cursor", "vscode", "other"]
Source = Literal["accessibility", "ocr", "manual"]
Skill = Literal[
    "none", "goal", "audience", "format", "constraints", "preserve", "concision",
    "context", "model", "mcp", "skills", "search", "automation",
]
Panel = Literal["overlay", "dashboard", "settings", "onboarding"]

NonBlank = Annotated[str, StringConstraints(pattern=r"\S")]
Id = Annotated[str, StringConstraints(pattern=r"\S", max_length=MAX_ID)]
Count = Annotated[int, Field(ge=0, le=MAX_SAFE_INTEGER)]
Revision = Annotated[int, Field(ge=1, le=MAX_SAFE_INTEGER)]
Level = Annotated[int, Field(ge=1, le=5)]
DraftText = Annotated[str, StringConstraints(pattern=r"\S", max_length=MAX_TEXT)]


def _when(field: str, values: list[str], then: dict[str, Any], otherwise: dict[str, Any] | None = None) -> dict[str, Any]:
    rule: dict[str, Any] = {
        "if": {"properties": {field: {"enum": values}}, "required": [field]},
        "then": {"properties": then},
    }
    if otherwise is not None:
        rule["else"] = {"properties": otherwise}
    return rule


_NULL = {"type": "null"}
_TEXT = {"type": "string"}


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class Ref(Contract):
    draftId: Id
    revision: Revision


class AnalyzeRequest(Ref):
    model_config = ConfigDict(
        json_schema_extra={
            "allOf": [
                _when("mode", ["auto"], {"remoteAllowed": {"const": False}}),
                _when("mode", ["auto", "ask"], {"choiceId": _NULL}),
                {
                    "if": {"properties": {"remoteAllowed": {"const": True}}, "required": ["remoteAllowed"]},
                    "then": {"properties": {"context": {"const": ""}}},
                },
            ]
        }
    )

    requestId: Id
    platform: Platform
    source: Source
    text: DraftText
    context: Annotated[str, StringConstraints(max_length=MAX_CONTEXT)]
    mode: Literal["auto", "review", "ask"]
    choiceId: NonBlank | None
    level: Level
    remoteAllowed: bool

    @model_validator(mode="after")
    def _rules(self) -> "AnalyzeRequest":
        if self.mode == "auto" and self.remoteAllowed:
            raise ValueError("auto requires remoteAllowed=false")
        if self.mode != "review" and self.choiceId is not None:
            raise ValueError("choiceId is only for review")
        if self.remoteAllowed and self.context:
            raise ValueError("remote requests require an empty context")
        return self


class Usage(Contract):
    model_config = ConfigDict(
        json_schema_extra={
            "allOf": [
                _when(
                    "basis", ["none"],
                    {"inputTokens": _NULL, "outputTokens": _NULL},
                    {"inputTokens": {"type": "integer"}, "outputTokens": {"type": "integer"}},
                )
            ]
        }
    )

    engine: Literal["local", "remote", "mock"]
    model: str
    inputTokens: Count | None
    outputTokens: Count | None
    basis: Literal["measured", "estimated", "none"]
    latencyMs: Count

    @model_validator(mode="after")
    def _rules(self) -> "Usage":
        known = (self.inputTokens is not None, self.outputTokens is not None)
        if known != ((False, False) if self.basis == "none" else (True, True)):
            raise ValueError("token counts do not match basis")
        return self


class Choice(Contract):
    id: NonBlank
    label: NonBlank


class Analysis(Ref):
    model_config = ConfigDict(
        json_schema_extra={
            "allOf": [
                _when(
                    "status", ["clarify"],
                    {"question": _TEXT, "choices": {"minItems": 2, "maxItems": 4}},
                    {"question": _NULL, "choices": {"maxItems": 0}},
                ),
                _when(
                    "status", ["suggest"],
                    {"suggestionId": _TEXT, "rewrite": _TEXT},
                    {"suggestionId": _NULL, "rewrite": _NULL},
                ),
                _when("status", ["clarify", "suggest", "tip"], {"tip": {"pattern": r"\S"}}),
            ]
        }
    )

    requestId: Id
    status: Literal["pass", "clarify", "suggest", "tip"]
    question: NonBlank | None
    choices: list[Choice]
    suggestionId: NonBlank | None
    rewrite: NonBlank | None
    tip: str
    skill: Skill
    usage: Usage

    @model_validator(mode="after")
    def _rules(self) -> "Analysis":
        if self.status == "clarify":
            if self.question is None or not 2 <= len(self.choices) <= 4:
                raise ValueError("clarify requires a question and 2-4 choices")
            if len({choice.id for choice in self.choices}) != len(self.choices):
                raise ValueError("choice ids must be unique")
        elif self.question is not None or self.choices:
            raise ValueError("only clarify has a question and choices")
        if self.status == "suggest":
            if self.suggestionId is None or self.rewrite is None:
                raise ValueError("suggest requires suggestionId and rewrite")
        elif self.suggestionId is not None or self.rewrite is not None:
            raise ValueError("only suggest has suggestionId and rewrite")
        if self.status != "pass" and not self.tip.strip():
            raise ValueError("tip is required")
        return self


class GhostEvent(Ref):
    eventId: Id
    kind: Literal["applied", "copied", "kept", "undone", "independent", "retry", "completed"]
    skill: Skill


class Stats(Contract):
    analyzed: Count
    applied: Count
    copied: Count
    kept: Count
    undone: Count
    independent: Count
    retries: Count
    completed: Count
    measuredCoachTokens: Count
    estimatedCoachTokens: Count
    level: Level


class Failure(Contract):
    code: Literal[
        "BAD_REQUEST", "UNAUTHORIZED", "UNAVAILABLE", "TIMEOUT", "STALE", "TARGET_CHANGED",
        "COPY_ONLY", "PERMISSION_DENIED", "CANCELLED", "INTERNAL",
    ]
    message: str
    retryable: bool


class Ok(Contract):
    ok: Literal[True]


class Health(Ok):
    version: Literal["1.0.0"]


class Settings(Contract):
    paused: bool
    showHints: bool
    startAtLogin: bool
    autoLocal: bool


class Draft(Ref):
    platform: Platform
    source: Source
    text: str
    canApply: bool

    @model_validator(mode="after")
    def _rules(self) -> "Draft":
        if self.canApply and self.source != "accessibility":
            raise ValueError("ocr and manual drafts are copy only")
        return self


class Snapshot(Contract):
    seq: Count
    panel: Panel
    mascot: Literal["idle", "wave", "reading", "idea", "thumbs-up", "sparkle", "sleep", "fade"]
    connection: Literal["online", "offline", "demo"]
    capture: Literal["off", "active", "denied"]
    settings: Settings
    draft: Draft | None
    analysis: Analysis | None
    busy: bool
    undoId: Id | None
    stats: Stats
    error: Failure | None

    @model_validator(mode="after")
    def _rules(self) -> "Snapshot":
        if self.draft and self.analysis:
            if (self.draft.draftId, self.draft.revision) != (self.analysis.draftId, self.analysis.revision):
                raise ValueError("analysis must match the draft")
        return self


class ReviewCommand(Ref):
    type: Literal["review"]
    choiceId: NonBlank | None
    remote: bool


class AskCommand(Contract):
    type: Literal["ask"]
    text: DraftText
    remote: bool


class ManualCommand(Contract):
    type: Literal["manual"]
    text: DraftText


class SuggestionCommand(Ref):
    type: Literal["apply", "copy"]
    suggestionId: NonBlank


class DraftCommand(Ref):
    type: Literal["keep", "retry", "completed"]


class UndoCommand(Contract):
    type: Literal["undo"]
    undoId: Id


class PanelCommand(Contract):
    type: Literal["panel"]
    panel: Panel


class SettingsCommand(Contract):
    type: Literal["settings"]
    settings: Settings


class SimpleCommand(Contract):
    type: Literal["startCapture", "stopCapture", "refreshStats", "clearHistory"]


Command = Annotated[
    Union[
        ReviewCommand, AskCommand, ManualCommand, SuggestionCommand, DraftCommand,
        UndoCommand, PanelCommand, SettingsCommand, SimpleCommand,
    ],
    Field(discriminator="type"),
]
Receipt = Union[Ok, Failure]

# contracts/schema.json 의 $defs 로 내보내는 공개 타입
PUBLIC_TYPES: dict[str, Any] = {
    "Platform": Platform, "Source": Source, "Skill": Skill, "Ref": Ref,
    "AnalyzeRequest": AnalyzeRequest, "Usage": Usage, "Analysis": Analysis,
    "GhostEvent": GhostEvent, "Stats": Stats, "Failure": Failure, "Panel": Panel,
    "Settings": Settings, "Draft": Draft, "Snapshot": Snapshot, "Command": Command,
    "Receipt": Receipt, "Ok": Ok, "Health": Health,
}

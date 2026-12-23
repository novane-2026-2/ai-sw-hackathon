"""JSON boundary for v1.0.0. Never put the offending value in an error."""
from dataclasses import dataclass
from time import perf_counter
from uuid import uuid4

SKILLS = frozenset(
    "none goal audience format constraints preserve concision context model mcp skills "
    "search automation".split()
)
_FIELDS = {
    "requestId", "draftId", "revision", "platform", "source", "text", "context",
    "mode", "choiceId", "level", "remoteAllowed",
}
_PLATFORMS = {"chatgpt", "claude", "gemini", "grok", "perplexity", "cursor", "vscode", "other"}
_SOURCES = {"accessibility", "ocr", "manual"}


def validate(request: dict) -> None:
    """Malformed requests are ValueError, never a misleading pass or a remote call."""
    if type(request) is not dict or set(request) != _FIELDS:
        raise ValueError("Invalid AnalyzeRequest fields")
    for key in ("requestId", "draftId", "text", "context", "platform", "mode", "source"):
        if type(request[key]) is not str or (key != "context" and not request[key].strip()):
            raise ValueError(f"Invalid {key}")
    if request["source"] not in _SOURCES or request["platform"] not in _PLATFORMS:
        raise ValueError("Invalid source or platform")
    if type(request["revision"]) is not int or request["revision"] < 1:
        raise ValueError("Invalid revision")
    if type(request["level"]) is not int or not 1 <= request["level"] <= 5:
        raise ValueError("Invalid level")
    if len(request["text"]) > 16000 or len(request["context"]) > 2000:
        raise ValueError("Text or context exceeds v1 limits")
    mode = request["mode"]
    if mode not in ("auto", "review", "ask") or type(request["remoteAllowed"]) is not bool:
        raise ValueError("Invalid analysis mode")
    if mode == "auto" and request["remoteAllowed"]:
        raise ValueError("Automatic analysis must be local")
    choice = request["choiceId"]
    if choice is not None and (mode != "review" or type(choice) is not str):
        raise ValueError("Invalid choice")


@dataclass(frozen=True)
class Advice:
    status: str = "pass"
    skill: str = "none"
    tip: str = ""
    rewrite: str | None = None
    question: str | None = None
    choices: tuple[tuple[str, str], ...] = ()

    def __post_init__(self):
        if self.skill not in SKILLS or self.status not in ("pass", "suggest", "clarify", "tip"):
            raise ValueError("Invalid analysis")
        if self.status != "pass" and not self.tip.strip():
            raise ValueError("Missing tip")
        if self.status == "clarify":
            if not self.question or not 2 <= len(self.choices) <= 4:
                raise ValueError("Invalid question")
            if len(dict(self.choices)) != len(self.choices) or not all(k and v for k, v in self.choices):
                raise ValueError("Invalid choices")
        elif self.question is not None or self.choices:
            raise ValueError("Unexpected question")
        if self.status == "suggest":
            if not self.rewrite or not self.rewrite.strip() or len(self.rewrite) > 16000:
                raise ValueError("Invalid rewrite")
        elif self.rewrite is not None:
            raise ValueError("Unexpected rewrite")

    def response(self, request: dict, started: float, model: str | None = None,
                 counts: tuple[int, int] | None = None, *,
                 local_model: str = "ghost-rules-v1") -> dict:
        return {
            "requestId": request["requestId"],
            "draftId": request["draftId"],
            "revision": request["revision"],
            "status": self.status,
            "question": self.question,
            "choices": [{"id": key, "label": label} for key, label in self.choices],
            "suggestionId": uuid4().hex if self.status == "suggest" else None,
            "rewrite": self.rewrite,
            "tip": self.tip,
            "skill": self.skill,
            "usage": {
                "engine": "remote" if model else "local",
                "model": model or local_model,
                "inputTokens": counts[0] if counts is not None else None,
                "outputTokens": counts[1] if counts is not None else None,
                "basis": "measured" if counts is not None else "none",
                "latencyMs": max(0, round((perf_counter() - started) * 1000)),
            },
        }

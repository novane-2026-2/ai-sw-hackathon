"""SQLite 저장소. 원문·개선문·팁은 저장하지 않고 ID, 분류, 수치만 저장한다.

모든 메서드는 한 스레드에서만 호출한다(service.py의 DB 실행기).
"""

import sqlite3
import time
from collections import OrderedDict
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import get_args

from server.ghost_api.level import compute_level
from server.ghost_api.models import Analysis, AnalyzeRequest, GhostEvent, Skill, Stats

TOMBSTONES = 10_000
PROFILE_SKILLS = frozenset(get_args(Skill)) - {"none"}

MIGRATIONS: list[list[str]] = [
    [
        """CREATE TABLE requests (
            request_id TEXT PRIMARY KEY,
            draft_id TEXT NOT NULL,
            revision INTEGER NOT NULL,
            mode TEXT NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('started', 'done', 'failed', 'cancelled')),
            status TEXT,
            skill TEXT,
            engine TEXT,
            basis TEXT,
            input_tokens INTEGER,
            output_tokens INTEGER,
            engine_latency_ms INTEGER,
            server_latency_ms INTEGER,
            created_at INTEGER NOT NULL
        ) STRICT""",
        "CREATE INDEX requests_draft ON requests (draft_id, revision)",
        """CREATE TABLE events (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT NOT NULL UNIQUE,
            draft_id TEXT NOT NULL,
            revision INTEGER NOT NULL,
            kind TEXT NOT NULL,
            skill TEXT NOT NULL,
            created_at INTEGER NOT NULL
        ) STRICT""",
        "CREATE INDEX events_draft ON events (draft_id, kind, revision)",
    ],
]

# 독립 작성으로 인정하는 초안: 이전 버전에서 코칭이 필요했고, 같은 버전이 검사를 통과했으며,
# 그 버전까지 제안을 적용하거나 복사하지 않았다. 이벤트 도착 순서에는 의존하지 않는다.
INDEPENDENT_DRAFTS = """
    SELECT e.draft_id AS draft_id, MAX(e.seq) AS seq FROM events e
    WHERE e.kind = 'independent'
      AND EXISTS (SELECT 1 FROM requests r WHERE r.draft_id = e.draft_id AND r.revision = e.revision
                  AND r.state = 'done' AND r.status = 'pass')
      AND EXISTS (SELECT 1 FROM requests r WHERE r.draft_id = e.draft_id AND r.revision < e.revision
                  AND r.state = 'done' AND r.status <> 'pass')
      AND NOT EXISTS (SELECT 1 FROM events a WHERE a.draft_id = e.draft_id AND a.revision <= e.revision
                      AND a.kind IN ('applied', 'copied'))
    GROUP BY e.draft_id
"""

# 같은 버전의 재검토와 선택지 클릭은 별도 시도로 세지 않는다.
# SQLite의 단일 MAX(rowid)는 고유한 행이므로 해당 행의 skill/status를 사용한다.
# 최근 두 버전에서 같은 문제가 수동 검토로 확인된 경우에만 한 건이 된다.
# 자동 검토는 실패를 만들 수 없으며 뒤늦은 통과는 미해결 상태를 해제한다.
MISSED_DRAFTS = """
    WITH revisions AS (
        SELECT draft_id, revision, skill, status, MAX(rowid) AS position
        FROM requests
        WHERE state = 'done' AND mode = 'review'
        GROUP BY draft_id, revision
    ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY draft_id ORDER BY revision DESC) AS rank
        FROM revisions
    )
    SELECT draft_id, skill, MAX(position) AS position
    FROM ranked r
    WHERE rank <= 2 AND status IN ('clarify', 'suggest')
      AND NOT EXISTS (
        SELECT 1 FROM requests p WHERE p.draft_id = r.draft_id AND p.revision >= r.revision
          AND p.state = 'done' AND p.mode <> 'ask' AND p.status = 'pass'
      )
    GROUP BY draft_id, skill HAVING COUNT(*) = 2
"""


class IdReused(Exception):
    pass


class SchemaTooNew(Exception):
    pass


class Tombstones:
    """삭제한 기록의 ID만 프로세스 메모리에 남겨, 늦게 온 재전송이 다시 집계되지 않게 한다."""

    def __init__(self) -> None:
        self._ids: OrderedDict[str, None] = OrderedDict()

    def add(self, ids: Iterable[str]) -> None:
        self._ids.update((item, None) for item in ids)
        while len(self._ids) > TOMBSTONES:
            self._ids.popitem(last=False)

    def __contains__(self, item: str) -> bool:
        return item in self._ids


class Store:
    def __init__(self, path: Path):
        self._deleted_requests = Tombstones()
        self._deleted_events = Tombstones()
        self._profile_cache: dict[str, dict[str, int]] | None = None
        self._profile_version = -1
        self._db = sqlite3.connect(path, isolation_level=None, timeout=2, check_same_thread=False)
        try:
            self._db.row_factory = sqlite3.Row
            self._db.execute("PRAGMA journal_mode = WAL")
            self._db.execute("PRAGMA secure_delete = ON")
            self._migrate()
        except BaseException:
            self._db.close()
            raise

    @contextmanager
    def _write(self) -> Iterator[sqlite3.Connection]:
        self._db.execute("BEGIN IMMEDIATE")
        try:
            yield self._db
        except BaseException:
            self._db.execute("ROLLBACK")
            raise
        self._db.execute("COMMIT")

    def _migrate(self) -> None:
        with self._write() as db:
            current = db.execute("PRAGMA user_version").fetchone()[0]
            if current > len(MIGRATIONS):
                raise SchemaTooNew("database was created by a newer version")
            for version, statements in enumerate(MIGRATIONS[current:], start=current + 1):
                for statement in statements:
                    db.execute(statement)
                db.execute(f"PRAGMA user_version = {version}")

    def claim(self, request: AnalyzeRequest, reclaim: bool = False) -> None:
        """분석 시작을 기록한다. 이미 쓴 requestId면 IdReused."""
        if request.requestId in self._deleted_requests:
            raise IdReused
        with self._write() as db:
            if reclaim:
                db.execute("DELETE FROM requests WHERE request_id = ? AND state <> 'done'", (request.requestId,))
            cursor = db.execute(
                "INSERT OR IGNORE INTO requests (request_id, draft_id, revision, mode, state, created_at)"
                " VALUES (?, ?, ?, ?, 'started', ?)",
                (request.requestId, request.draftId, request.revision, request.mode, int(time.time())),
            )
            if cursor.rowcount == 0:
                raise IdReused

    def finish(self, analysis: Analysis, server_latency_ms: int) -> None:
        """그사이 기록이 삭제되어 시작 행이 없으면 아무것도 쓰지 않는다."""
        usage = analysis.usage
        with self._write() as db:
            db.execute(
                "UPDATE requests SET state = 'done', status = ?, skill = ?, engine = ?, basis = ?,"
                " input_tokens = ?, output_tokens = ?, engine_latency_ms = ?, server_latency_ms = ?"
                " WHERE request_id = ? AND state = 'started'",
                (
                    analysis.status, analysis.skill, usage.engine, usage.basis, usage.inputTokens,
                    usage.outputTokens, usage.latencyMs, server_latency_ms, analysis.requestId,
                ),
            )
            # A draft with only automatic checks cannot affect the profile. Avoid
            # replaying unrelated history on every typing pause.
            if self._profile_cache is not None and db.execute(
                "SELECT 1 FROM requests WHERE draft_id=? AND state='done' AND mode='review'"
                " UNION ALL SELECT 1 FROM events WHERE draft_id=? AND kind='independent' LIMIT 1",
                (analysis.draftId, analysis.draftId),
            ).fetchone():
                self._profile_cache = None

    def abandon(self, request_id: str, state: str) -> None:
        with self._write() as db:
            db.execute(
                "UPDATE requests SET state = ? WHERE request_id = ? AND state = 'started'", (state, request_id)
            )

    def add_event(self, event: GhostEvent) -> None:
        if event.eventId in self._deleted_events:
            return
        values = (event.draftId, event.revision, event.kind, event.skill)
        with self._write() as db:
            row = db.execute(
                "SELECT draft_id, revision, kind, skill FROM events WHERE event_id = ?", (event.eventId,)
            ).fetchone()
            if row is None:
                db.execute(
                    "INSERT INTO events (event_id, draft_id, revision, kind, skill, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?)",
                    (event.eventId, *values, int(time.time())),
                )
                self._profile_cache = None
            elif tuple(row) != values:
                raise IdReused

    def profile(self) -> dict[str, dict[str, int]]:
        """기존 기록에서 복원한 집계의 복사본만 반환한다. 원문과 ID는 포함하지 않는다."""
        version = self._db.execute("PRAGMA data_version").fetchone()[0]
        if self._profile_cache is None or self._profile_version != version:
            self._profile_cache = self._rebuild_profile()
            self._profile_version = version
        return {skill: values.copy() for skill, values in self._profile_cache.items()}

    def _rebuild_profile(self) -> dict[str, dict[str, int]]:
        # 같은 초안의 마지막 결정만 반영한다. 복원은 적용 직후의 새 버전에서
        # skill=none으로 도착할 수 있으므로, 원래 적용된 제안의 분류를 사용한다.
        decisions = {}
        resolved = set()
        for draft, kind, skill in self._db.execute(
            "SELECT draft_id, kind, skill FROM events WHERE kind IN"
            " ('applied','copied','kept','undone','completed') ORDER BY draft_id, revision, seq"
        ):
            resolved.add(draft)
            if kind == "completed":
                continue
            if kind == "undone" and skill == "none" and draft in decisions:
                skill = decisions[draft][0]
            if skill in PROFILE_SKILLS:
                decisions[draft] = (skill, "accepted" if kind in ("applied", "copied") else "dismissed")

        # 두 종류의 숙련도 신호를 동일한 시간축(분석 행 순서)으로 합친다.
        changes = []
        for draft, skill, position in self._db.execute(f"""
            SELECT e.draft_id, e.skill, MAX(r.rowid)
            FROM ({INDEPENDENT_DRAFTS}) i JOIN events e ON i.seq=e.seq
            JOIN requests r ON r.draft_id=e.draft_id AND r.revision=e.revision
            WHERE r.state='done' AND r.status='pass' GROUP BY e.draft_id, e.skill
        """):
            resolved.add(draft)
            if skill in PROFILE_SKILLS:
                changes.append((position, skill, "independent"))
        for draft, skill, position in self._db.execute(MISSED_DRAFTS):
            if draft not in resolved and skill in PROFILE_SKILLS:
                changes.append((position, skill, "missed"))
        if not changes and not decisions:
            return {}
        try:
            from engine.ghost_ai.personalization import record
        except ModuleNotFoundError:
            # A standalone mock deployment can run without the engine package.
            return {}

        profile = {}
        for _, skill, kind in sorted(changes):
            profile = record(profile, skill, kind)
        for skill, kind in decisions.values():
            profile = record(profile, skill, kind)
        return profile

    def stats(self) -> Stats:
        self._db.execute("BEGIN")  # 한 시점의 값만 읽는다
        try:
            kinds = dict(self._db.execute("SELECT kind, COUNT(*) FROM events GROUP BY kind").fetchall())
            analyzed = self._db.execute("SELECT COUNT(*) FROM requests WHERE state = 'done'").fetchone()[0]
            tokens = dict(
                self._db.execute(
                    "SELECT basis, SUM(input_tokens + output_tokens) FROM requests"
                    " WHERE state = 'done' AND basis <> 'none' GROUP BY basis"
                ).fetchall()
            )
            independent = {row["draft_id"]: row["seq"] for row in self._db.execute(INDEPENDENT_DRAFTS)}
            assisted = {
                row["draft_id"]: row["seq"]
                for row in self._db.execute(
                    "SELECT draft_id, MAX(seq) AS seq FROM events"
                    " WHERE kind IN ('applied', 'copied') GROUP BY draft_id"
                )
            }
        finally:
            self._db.execute("COMMIT")
        # 같은 초안에서 나중에 도움을 받았더라도 앞서 인정된 독립 작성은 유지하고 한 번만 센다.
        outcomes = [(seq, False) for draft, seq in assisted.items() if draft not in independent]
        outcomes += [(seq, True) for seq in independent.values()]
        return Stats(
            analyzed=analyzed,
            applied=kinds.get("applied", 0),
            copied=kinds.get("copied", 0),
            kept=kinds.get("kept", 0),
            undone=kinds.get("undone", 0),
            independent=len(independent),
            retries=kinds.get("retry", 0),
            completed=kinds.get("completed", 0),
            measuredCoachTokens=tokens.get("measured", 0),
            estimatedCoachTokens=tokens.get("estimated", 0),
            level=compute_level([ok for _, ok in sorted(outcomes)]),
        )

    def clear(self) -> None:
        with self._write() as db:
            requests = [row[0] for row in db.execute("SELECT request_id FROM requests ORDER BY created_at")]
            events = [row[0] for row in db.execute("SELECT event_id FROM events ORDER BY seq")]
            db.execute("DELETE FROM requests")
            db.execute("DELETE FROM events")
            db.execute("DELETE FROM sqlite_sequence")
            self._profile_cache = None
        self._deleted_requests.add(requests)
        self._deleted_events.add(events)
        self._db.execute("PRAGMA wal_checkpoint(TRUNCATE)")

    def close(self) -> None:
        self._db.close()

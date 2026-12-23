import sqlite3
import unittest
from contextlib import closing
from pathlib import Path

from server.ghost_api.config import ConfigError, default_data_dir, load_config
from server.ghost_api.level import compute_level
from server.ghost_api.store import MIGRATIONS, IdReused, SchemaTooNew, Store
from server.tests.support import TOKEN, TempDirCase, analysis, event, request


class StoreTest(TempDirCase):
    def setUp(self):
        super().setUp()
        self.path = self.folder / "ghost.sqlite3"
        self.store = self.open()

    def open(self) -> Store:
        store = Store(self.path)
        self.addCleanup(store.close)
        return store

    def analyzed(self, request_id: str, draft: str, revision: int, status: str = "pass", **usage) -> None:
        item = request(requestId=request_id, draftId=draft, revision=revision)
        extra = {"pass": {}, "tip": {"tip": "팁"}}[status]
        self.store.claim(item)
        self.store.finish(analysis(item, status=status, usage=usage, **extra), 3)

    def improved(self, draft: str) -> None:
        self.analyzed(f"{draft}-1", draft, 1, "tip")
        self.analyzed(f"{draft}-2", draft, 2)
        self.store.add_event(event(f"{draft}-i", "independent", draft, 2))

    def test_history_survives_reopen_and_ids_stay_used(self):
        self.improved("a")
        self.store.close()
        self.store = self.open()
        self.assertEqual((self.store.stats().analyzed, self.store.stats().independent), (2, 1))
        self.assertRaises(IdReused, self.store.claim, request(requestId="a-1"))

    def test_newer_schema_is_refused_and_untouched(self):
        self.store.close()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute(f"PRAGMA user_version = {len(MIGRATIONS) + 1}")
        self.assertRaises(SchemaTooNew, Store, self.path)

    def test_failed_migration_rolls_back(self):
        self.improved("a")
        self.store.close()
        MIGRATIONS.append(["CREATE TABLE extra (id INTEGER)", "NOT SQL"])
        self.addCleanup(MIGRATIONS.pop)
        self.assertRaises(sqlite3.OperationalError, Store, self.path)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], len(MIGRATIONS) - 1)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM sqlite_master WHERE name = 'extra'").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM requests").fetchone()[0], 2)

    def test_tokens_are_kept_apart(self):
        self.analyzed("r1", "a", 1, basis="measured", inputTokens=10, outputTokens=5)
        self.analyzed("r2", "a", 2, basis="estimated", inputTokens=3, outputTokens=4)
        self.analyzed("r3", "a", 3)
        stats = self.store.stats()
        self.assertEqual((stats.analyzed, stats.measuredCoachTokens, stats.estimatedCoachTokens), (3, 15, 7))

    def test_each_kind_has_its_own_counter(self):
        for index, kind in enumerate(("applied", "copied", "kept", "undone", "retry", "completed")):
            for copy in range(index + 1):
                self.store.add_event(event(f"{kind}-{copy}", kind))
        stats = self.store.stats()
        self.assertEqual(
            (stats.applied, stats.copied, stats.kept, stats.undone, stats.retries, stats.completed), (1, 2, 3, 4, 5, 6)
        )

    def test_independent_requires_self_improvement(self):
        self.improved("good")
        self.store.add_event(event("again", "independent", "good", 2))
        self.improved("helped")
        self.store.add_event(event("late", "copied", "helped", 1))  # 늦게 도착해도 반영
        self.improved("helped-later")
        self.store.add_event(event("later", "applied", "helped-later", 3))
        self.analyzed("first", "first-try", 1)
        self.store.add_event(event("f", "independent", "first-try", 1))
        self.store.add_event(event("u", "independent", "unknown", 1))
        self.assertEqual(self.store.stats().independent, 2)

    def test_level_needs_independent_work(self):
        for index in range(30):
            self.store.add_event(event(f"a{index}", "applied", f"helped-{index}"))
        self.assertEqual(self.store.stats().level, 1)
        for index in range(20):
            self.improved(f"own-{index}")
        self.assertEqual(self.store.stats().level, 5)

    def test_clear_resets_everything(self):
        self.improved("a")
        self.store.clear()
        stats = self.store.stats().model_dump()
        self.assertEqual((stats.pop("level"), set(stats.values())), (1, {0}))


class LevelTest(unittest.TestCase):
    def test_thresholds(self):
        for independent, assisted, level in (
            (0, 0, 1), (4, 0, 1), (5, 0, 2), (3, 2, 2), (2, 3, 1), (6, 6, 3), (6, 7, 2), (10, 5, 4), (15, 3, 5), (15, 5, 4),
        ):
            with self.subTest(independent=independent, assisted=assisted):
                self.assertEqual(compute_level([False] * assisted + [True] * independent), level)

    def test_only_recent_drafts_count(self):
        self.assertEqual(compute_level([True] * 50 + [False] * 20), 1)


class ConfigTest(unittest.TestCase):
    def test_values(self):
        config = load_config({"GHOST_API_TOKEN": TOKEN, "GHOST_DATA_DIR": "/tmp/x"})
        self.assertEqual((config.port, config.engine, config.data_dir), (47831, "real", Path("/tmp/x")))
        self.assertNotIn(TOKEN, repr(config))
        self.assertIsNone(load_config({"GHOST_API_TOKEN": TOKEN, "GHOST_ENGINE": "mock", "GHOST_DATA_DIR": "/x"}).data_dir)
        windows = default_data_dir({"LOCALAPPDATA": "/local"}, "win32")
        self.assertEqual(windows, Path("/local/GHOST"))

    def test_bad_values_are_refused_without_echo(self):
        for change in ({"GHOST_API_TOKEN": ""}, {"GHOST_API_TOKEN": "secret"}, {"GHOST_PORT": "0"}, {"GHOST_PORT": "x"}, {"GHOST_ENGINE": "demo"}):
            with self.assertRaises(ConfigError) as caught:
                load_config({"GHOST_API_TOKEN": TOKEN, **change})
            self.assertNotIn("secret", str(caught.exception))


if __name__ == "__main__":
    unittest.main()

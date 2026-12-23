"""Local tests for the Windows companion. No browser, clipboard or user profile access."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools.native_pet import ASSETS, DELAYS, Pet, Profile, Task, auto_hint, layout, run_engine, tk, work_area


class GrowthTests(unittest.TestCase):
    def test_stale_responses_and_one_independent_outcome(self):
        p, t = Profile(), Task()
        t.change("이 PPT 좀 줄여줘.")
        first = t.request(1, "auto")
        newer = t.request(1, "review")
        self.assertFalse(t.receive(first, run_engine(first)))
        self.assertTrue(t.receive(newer, run_engine(newer)))
        self.assertEqual(t.answer["status"], "clarify")
        choice = t.request(1, "review", "body")
        self.assertTrue(t.receive(choice, run_engine(choice)))
        self.assertEqual(t.answer["status"], "suggest")
        self.assertEqual(t.text, "이 PPT 좀 줄여줘.")
        t.change("이 PPT 본문만 줄여줘. 장수와 수치는 그대로 유지해줘.")
        self.assertFalse(t.receive(choice, run_engine(choice)))
        ready = t.request(1, "review")
        self.assertTrue(t.receive(ready, run_engine(ready)))
        self.assertEqual(t.answer["status"], "pass")
        t.finish(p, True)
        t.finish(p, True)
        self.assertEqual(p.outcomes, [True])

    def test_accepted_suggestion_is_not_independent(self):
        t, p = Task(), Profile()
        t.change("엑셀 지출표 만들어줘")
        req = t.request(1, "review")
        self.assertFalse(req["remoteAllowed"])
        self.assertTrue(t.receive(req, run_engine(req)))
        t.finish(p, False)
        t.change(t.answer["rewrite"])
        req = t.request(1, "review")
        self.assertTrue(t.receive(req, run_engine(req)))
        t.finish(p, True)
        self.assertEqual(p.outcomes, [False])

    def test_no_independent_credit_for_repeated_text_or_pasted_rewrite(self):
        t, p = Task(), Profile()
        original = "엑셀 지출표 만들어줘"
        t.change(original)
        req = t.request(1, "review")
        self.assertTrue(t.receive(req, run_engine(req)))
        rewrite = t.answer["rewrite"]
        self.assertTrue(rewrite)
        for changed in (original, " 엑셀지출표\n만들어줘 ", rewrite, "\t" + rewrite + "\n", "  "):
            t.change(changed)
            req = t.request(1, "review")
            # Even a passing recheck should not override the draft's own history.
            self.assertTrue(t.receive(req, dict(req, status="pass")))
            t.finish(p, True)
            self.assertEqual(p.outcomes, [])

    def test_auto_feedback_tapers_off(self):
        for status, skill, levels in [
            ("pass", "none", [1]), ("suggest", "format", [1, 2]),
            ("tip", "skills", [1, 2, 3]), ("tip", "goal", [1, 2, 3]),
            ("tip", "context", [1, 2, 3, 4]), ("tip", "constraints", [1, 2, 3, 4]),
            ("clarify", "goal", [1, 2, 3, 4]),
        ]:
            answer = dict(status=status, skill=skill)
            self.assertEqual([i for i in range(1, 6) if auto_hint(i, answer)], levels)

    def test_graduation_is_once_and_history_is_bounded(self):
        p = Profile((-900, 310))
        self.assertEqual([p.add(True) for _ in range(15)].count("graduate"), 1)
        self.assertEqual(p.level, 5)
        for _ in range(10):
            p.add(False)
        self.assertLess(p.level, 5)
        with TemporaryDirectory() as folder:
            path = Path(folder) / "profile.json"
            p.save(path)
            self.assertEqual(set(json.loads(path.read_text())), {"position", "outcomes", "celebrated"})
            restored = Profile.load(path)
            self.assertEqual(restored.position, (-900, 310))
            self.assertNotIn("graduate", [restored.add(True) for _ in range(20)])
            self.assertEqual(restored.level, 5)
            self.assertEqual(len(restored.outcomes), 20)
            path.write_text("invalid")
            self.assertEqual(Profile.load(path), Profile())

    def test_clamp_and_tail_stay_on_screen(self):
        for area in [(-1920, -200, 0, 850), (20, 60, 1920, 1040)]:
            for mouse in [(-5000, -900), (-500, 400), (200, 40), (5000, 2400)]:
                x, y, bx, by, tip = layout(area, mouse, 128, 340, 300)
                self.assertGreaterEqual(min(x, bx), area[0])
                self.assertGreaterEqual(by, area[1])
                self.assertLessEqual(max(x + 128, bx + 340), area[2])
                self.assertLessEqual(y + 128, area[3])
                self.assertEqual(bx + tip, x + 64)
                self.assertEqual(by + 300, y)


class PetSmokeTests(unittest.TestCase):
    def setUp(self):
        try:
            self.root = tk.Tk()
        except tk.TclError:
            self.skipTest("Tk display unavailable")
        self.root.withdraw()
        self.folder = self.enterContext(TemporaryDirectory())
        self.errors = []
        self.root.report_callback_exception = lambda typ, *args: self.errors.append(typ.__name__)
        self.app = Pet(self.root, Path(self.folder) / "test.json")
        self.addCleanup(self.app.quit)
        self.root.update()

    def pump(self, condition, timeout=4):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            self.root.update()
            self.assertFalse(self.errors)
            if condition():
                return
            time.sleep(.01)
        self.fail("Timed out waiting for editor")

    def test_all_sprite_endpoints_and_accessibility(self):
        for label in DELAYS:
            with self.subTest(label=label):
                img = tk.PhotoImage(file=str(ASSETS / f"{label}.gif"), format="gif -index 31")
                self.assertEqual((img.width(), img.height()), (128, 128))
                self.assertTrue(img.transparency_get(0, 0))
                self.app.pose(label)
        self.app.motion()
        self.assertTrue(self.app.reduced)
        self.assertIsNone(self.app.animation)
        self.app.pause()
        self.assertEqual(self.app.face, "sleep")
        self.app.pause()
        self.assertEqual(self.app.face, "idle")

    def test_drag_and_click(self):
        app = self.app
        start = SimpleNamespace(x_root=app.x + 64, y_root=app.y + 64)
        target = SimpleNamespace(x_root=start.x_root - 140, y_root=start.y_root - 80)
        app.press(start)
        app.move(target)
        app.release(target)
        self.assertTrue(app.dragged)
        self.assertEqual(app.mode, "greeting")
        self.assertEqual(Profile.load(app.path).position, app.point)
        app.press(target)
        app.release(target)
        self.assertEqual(app.mode, "editor")
        app.press(target)
        app.release(target)
        self.assertFalse(app.mode)

    def test_drag_to_top_closes_card_and_preserves_draft(self):
        app = self.app
        app.editor()
        app.input.insert("1.0", "놓아도 초안 유지")
        self.root.update()
        mid = app.size // 2
        start = SimpleNamespace(x_root=app.x + mid, y_root=app.y + mid)
        top = work_area(self.root, (start.x_root, start.y_root))[1]
        target = SimpleNamespace(x_root=start.x_root, y_root=top + 6 + mid)
        app.press(start)
        app.move(target)
        app.release(target)
        self.assertFalse(app.mode)
        self.assertEqual(app.y, top + 6)
        self.assertEqual(Profile.load(app.path).position, (app.x, top + 6))
        app.editor()
        self.assertEqual(app.value(), "놓아도 초안 유지")
        app.close_card()
        self.assertEqual(app.y, top + 6)

    def test_launch_with_advanced_profile(self):
        for count, alpha in ((10, .65), (15, .43)):
            path = Path(self.folder) / "advanced.json"
            Profile(outcomes=[True] * count).save(path)
            app = Pet(tk.Toplevel(self.root), path)
            try:
                self.assertFalse(app.mode)
                self.assertAlmostEqual(app.root.attributes("-alpha"), alpha, delta=.01)
            finally:
                app.quit()

    def test_sparkle_only_after_successful_shortening(self):
        app = self.app
        phrase = "어 음 일단 혹시 괜찮다면 세종대 학생회 행사 소개를 존댓말로 두 문장 써줘. 잘 부탁해."
        for copy in (True, False):
            app.new_task()
            app.input.insert("1.0", phrase)
            self.root.update()
            app.review()
            self.pump(lambda: app.task.answer)
            answer = app.task.answer
            self.assertLess(len(answer["rewrite"]), len(phrase))
            self.assertNotEqual(app.face, "sparkle")
            with patch.object(self.root, "clipboard_clear"), patch.object(self.root, "clipboard_append") as append:
                if copy:
                    append.side_effect = tk.TclError
                    app.accept(answer, True)
                    self.assertNotEqual(app.face, "sparkle")
                    self.assertFalse(app.task.counted)
                    append.side_effect = None
                app.accept(answer, copy)
            self.root.update()
            self.assertEqual(app.face, "sparkle")
            self.assertEqual(app.value(), phrase if copy else answer["rewrite"])

    def test_approval_and_revert_are_local_only(self):
        app = self.app
        app.editor()
        phrase = "이 PPT 좀 줄여줘."
        app.input.insert("1.0", phrase)
        self.root.update()
        app.review()
        self.pump(lambda: app.task.answer and app.task.answer["status"] == "clarify")
        app.review("body")
        self.pump(lambda: app.task.answer and app.task.answer["status"] == "suggest")
        answer = app.task.answer
        self.assertEqual(app.value(), phrase)
        app.accept(answer, False)
        self.root.update()
        self.assertEqual(app.value(), answer["rewrite"])
        self.assertEqual(app.profile.outcomes, [False])
        app.undo()
        self.root.update()
        self.assertEqual(app.value(), phrase)
        self.assertIsNone(app.task.undo)
        self.assertFalse(self.errors)

    def test_degree_preview_does_not_graduate_or_erase_the_editor(self):
        app = self.app
        app.editor()
        app.input.insert("1.0", "엑셀 표 만들어 줘.")
        self.root.update()
        app.progress()
        app.preview_degree()
        self.root.update()
        self.assertEqual(app.face, "graduate")
        self.assertFalse(app.profile.celebrated)
        self.assertEqual(app.profile.outcomes, [])
        self.assertFalse(app.path.exists())
        app.progress()
        app.editor()
        self.assertEqual(app.value(), "엑셀 표 만들어 줘.")
        self.assertEqual(app.face, "idle")

    def test_graduate_then_still_accept_manual_help(self):
        app = self.app
        app.profile.outcomes = [True] * 14
        app.editor()
        app.input.insert("1.0", "이 PPT 좀 줄여줘.")
        self.root.update()
        app.review()
        self.pump(lambda: app.task.answer and app.task.answer["status"] == "clarify")
        app.input.replace("1.0", "end-1c", "본문만 줄여줘. 장수와 수치는 유지해줘.")
        self.root.update()
        app.review()
        self.pump(lambda: app.face == "graduate")
        self.assertTrue(Profile.load(app.path).celebrated)
        app.close_card()
        app.new_task()
        app.input.insert("1.0", "엑셀 지출표 만들어줘")
        self.root.update()
        self.assertIsNone(app.review_timer)
        app.review(auto=True)
        self.assertIsNone(app.task.request_id)
        app.review()
        self.pump(lambda: app.task.answer and app.task.answer["status"] == "suggest")
        self.assertTrue(app.task.answer["rewrite"])
        app.progress()
        app.clear()
        self.assertEqual(Profile.load(app.path).outcomes, [])


if __name__ == "__main__":
    unittest.main()

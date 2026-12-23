"""Local tests for the Windows companion. No browser, clipboard or user profile access."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from tools.native_pet import (ASSETS, DELAYS, Pet, Profile, Task, auto_hint, layout, remote_host,
                              run_engine, tk, work_area)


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

    def test_profile_migration_privacy_and_rolling_targets(self):
        self.assertEqual(Profile().next_goal(), 5)
        self.assertEqual(Profile(outcomes=[True] * 14 + [False] * 6).next_goal(), 16)
        self.assertEqual(Profile(outcomes=[False] * 6 + [True] * 14).next_goal(), 2)
        self.assertIsNone(Profile(outcomes=[True] * 15).next_goal())
        with TemporaryDirectory() as folder:
            path = Path(folder) / "profile.json"
            legacy = dict(position=[-100, 60], outcomes=[True] * 6, celebrated=False)
            path.write_text(json.dumps(legacy))
            p = Profile.load(path)
            self.assertEqual(p.level, 3)
            self.assertEqual(p.skills, {})
            path.write_text(json.dumps(dict(legacy, skills={"draft": "private"})))
            self.assertEqual(Profile.load(path), p)
            t = Task()
            t.change("엑셀 지출표 만들어줘")
            req = t.request(1, "review")
            t.receive(req, run_engine(req), p)
            t.finish(p, False)
            p.save(path)
            raw = json.loads(path.read_text())
            self.assertEqual(set(raw), set(legacy) | {"skills"})
            self.assertEqual(set(raw["skills"]), {"skills/xlsx"})
            self.assertTrue(all(type(n) is int for n in raw["skills"]["skills/xlsx"].values()))
            self.assertNotIn(t.text, json.dumps(raw, ensure_ascii=False))
            self.assertEqual(Profile.load(path), p)

    def test_real_repeated_misses_target_coaching_without_typing_penalty(self):
        p = Profile()
        for _ in range(2):
            t = Task()
            for text, mode in [("이 PPT 좀 줄여줘.", "review"), ("이 PPT 좀 줄여줘.", "review"),
                               ("새 PPT 좀 줄여줘.", "auto")]:
                t.change(text)
                req = t.request(1, mode)
                before = p.skills
                t.receive(req, run_engine(req, skills=p.skills), p)
                self.assertIs(p.skills, before)
            for text in ("동아리 소개 PPT 좀 줄여줘.", "내가 만든 발표용 PPT 좀 줄여줘."):
                t.change(text)
                req = t.request(1, "review")
                t.receive(req, run_engine(req, skills=p.skills), p)
        self.assertEqual(p.skills["goal"]["missed"], 2)
        self.assertEqual(p.outcomes, [])
        t.change("이 PPT 좀 줄여줘.")
        req = t.request(1, "review")
        self.assertNotEqual(run_engine(req)["tip"], run_engine(req, skills=p.skills)["tip"])
        t.change("본문만 줄여줘. 장수와 수치는 유지해줘.")
        for mode in ("auto", "review", "review"):
            req = t.request(1, mode)
            t.receive(req, run_engine(req, skills=p.skills), p)
            t.finish(p, True)
            if mode == "auto":
                self.assertFalse(t.counted)
        self.assertEqual(p.skills["goal"]["independent"], 1)
        self.assertEqual(p.skills["goal"]["recentMisses"], 0)
        self.assertEqual(p.outcomes, [True])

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
        # Never query the real provider environment or allow network calls in UI tests.
        self.environment = self.enterContext(patch("tools.native_pet.os"))
        self.environment.getenv.return_value = "0"
        self.config = self.enterContext(patch("tools.native_pet.provider.configuration", return_value=None))
        self.remote = self.enterContext(patch("tools.native_pet.provider.complete", return_value=None))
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

    def enable_fake_coach(self):
        self.environment.getenv.return_value = "1"
        self.config.return_value = ("https://coach.invalid/v1", "demo", None)

    def click(self, panel, title):
        self.root.update()
        def buttons(container):
            for child in container.winfo_children():
                if isinstance(child, tk.Canvas):
                    yield child
                else:
                    yield from buttons(child)
        for button in buttons(panel):
            if any(button.type(item) == "text" and button.itemcget(item, "text") == title
                   for item in button.find_all()):
                button.event_generate("<Button-1>", x=5, y=5)
                self.root.update()
                self.assertFalse(self.errors)
                return
        self.fail(f"Missing button {title}")

    def notes(self):
        return " ".join(child.cget("text") for child in self.app.feedback.winfo_children()
                        if isinstance(child, tk.Label))

    def test_external_requires_flag_configuration_and_safe_origin(self):
        app = self.app
        app.editor()
        self.config.assert_not_called()
        self.environment.getenv.return_value = "1"
        self.assertIsNone(remote_host())
        self.enable_fake_coach()
        self.assertEqual(remote_host(), "https://coach.invalid")
        for origin in ("http://coach.invalid", "https://who@coach.invalid", "https://coach.invalid/?private",
                       "https://coach.invalid:99999", "https://[malformed"):
            self.config.return_value = (origin, "demo", None)
            self.assertIsNone(remote_host())
        self.remote.assert_not_called()

    def test_external_requires_one_approval_for_each_review(self):
        self.enable_fake_coach()
        app = self.app
        app.editor()
        phrase = "대학 신입생에게 보낼 동아리 환영 문자를 존댓말로 두 문장 써줘."
        app.input.insert("1.0", phrase)
        self.root.update()
        self.remote.return_value = (dict(status="pass", skill="none", tip="", addition=None), "demo", (17, 6))
        self.click(app.head, "외부 코칭")
        self.assertIn("https://coach.invalid", self.notes())
        self.assertNotIn("/v1", self.notes())
        self.assertIn("비용", self.notes())
        grant = app.pending_consent
        self.assertIsNotNone(grant)
        self.remote.assert_not_called()
        self.click(app.feedback, "이번 한 번 허용")
        self.pump(lambda: app.task.external_review)
        self.remote.assert_awaited_once_with(phrase, "review", 1)
        self.assertIn("외부 코칭 결과", self.notes())
        self.assertIn("입력 17 / 출력 6", self.notes())
        self.assertIsNone(app.pending_consent)
        app.review(approval=grant)
        for automatic in (False, True):
            previous = app.task.answer
            app.review(auto=automatic)
            self.pump(lambda: app.task.answer is not previous)
            self.assertFalse(app.task.external_review)
        self.remote.assert_awaited_once()
        self.assertEqual(app.value(), phrase)
        self.assertFalse(app.path.exists())

    def test_external_cancel_edit_close_and_destination_change_invalidate_approval(self):
        self.enable_fake_coach()
        app = self.app
        app.editor()
        app.input.insert("1.0", "강아지와 산책하는 일기 두 문장을 써 줘.")
        self.root.update()
        with patch.object(app.pool, "submit") as submit:
            app.confirm_remote()
            grant = app.pending_consent
            self.click(app.feedback, "취소")
            app.review(approval=grant)
            app.confirm_remote()
            grant = app.pending_consent
            app.input.insert("end", " 조금 더 재밌게.")
            app.review(approval=grant)  # Even before Tk dispatches the edit notification.
            self.root.update()
            app.confirm_remote()
            grant = app.pending_consent
            app.close_card()
            app.editor()
            app.review(approval=grant)
            app.confirm_remote()
            self.config.return_value = ("https://other.invalid", "demo", None)
            app.review(approval=app.pending_consent)
            self.assertIsNone(app.pending_consent)
            submit.assert_not_called()
        self.remote.assert_not_called()

    def test_external_ask_is_separate_and_local_fallback_is_honest(self):
        self.enable_fake_coach()
        app = self.app
        app.editor(True)
        question = "모델을 어떻게 고를까?"
        app.input.insert("1.0", question)
        self.root.update()
        app.confirm_remote()
        app.review(approval=app.pending_consent)
        self.pump(lambda: app.question.answer)
        self.remote.assert_awaited_once_with(question, "ask", 1)
        self.assertIn("로컬 검토 결과", self.notes())
        self.assertNotIn("토큰", self.notes())
        self.assertIsNone(app.task.answer)
        app.editor()
        app.input.insert("1.0", "이 PPT 좀 줄여줘.")
        self.root.update()
        app.confirm_remote()
        app.review(approval=app.pending_consent)
        self.pump(lambda: app.task.answer)
        self.assertEqual(app.task.answer["status"], "clarify")
        app.review("body")
        self.pump(lambda: app.task.answer["status"] == "suggest")
        self.assertFalse(app.task.external_review)
        self.remote.assert_awaited_once()

    def test_topic_dismissal_tapers_auto_only_and_reset_removes_preferences(self):
        app = self.app
        for _ in range(3):
            app.new_task()
            app.input.insert("1.0", "엑셀 지출표 만들어줘")
            self.root.update()
            app.review()
            self.pump(lambda: app.task.answer)
            app.diy()
            app.diy()
        self.assertEqual(app.profile.outcomes, [])
        row = Profile.load(app.path).skills["skills/xlsx"]
        self.assertEqual((row["dismissed"], row["progress"], row["missed"]), (3, 0, 0))
        for phrase, expected in [("엑셀 지출표 만들어줘", False), ("parse_date 함수의 날짜 오류를 고쳐줘.", True)]:
            app.new_task()
            app.input.insert("1.0", phrase)
            self.root.update()
            app.review(auto=True)
            self.pump(lambda: app.task.request_id is None)
            self.assertEqual(bool(app.task.answer), expected)
            if not expected:
                self.assertEqual(app.task.issue, 0)
                app.review()
                self.pump(lambda: app.task.answer)
        app.pause()
        app.review()
        self.assertIsNone(app.task.request_id)
        self.assertEqual(app.face, "sleep")
        app.progress()
        self.click(app.body, "역량별 기록")
        self.assertEqual(app.face, "sleep")
        self.assertEqual(app.mode, "skills")
        app.clear()
        self.assertEqual(Profile.load(app.path).skills, {})
        self.assertEqual(app.task.text, "")
        self.assertEqual(app.profile.level, 1)

    def test_forecast_long_tip_and_consent_scroll_on_small_display(self):
        self.enable_fake_coach()
        app = self.app
        with patch("tools.native_pet.work_area", return_value=(0, 20, 900, 20 + app.size + app.p(364))):
            app.editor()
            app.input.insert("1.0", "해커톤 심사위원용 PPT 만들어줘")
            self.root.update()
            app.confirm_remote()
            self.root.update()
            self.assertIn("이번 한 번", self.notes())
            self.assertIn("https://coach.invalid", self.notes())
            self.assertLessEqual(app.bh, app.p(364))
            self.assertLess(app.viewport.yview()[1], 1)
            app.viewport.yview_moveto(1)
            self.click(app.feedback, "취소")
            app.review()
            self.pump(lambda: app.task.answer)
            self.assertIn("예상 후속 요청", self.notes())
            self.assertEqual(len(app.task.answer["choices"]), 4)
            self.assertTrue(app.outer_scroll.winfo_ismapped())
            self.assertGreaterEqual(app.y - app.bh, 20)
            self.assertLessEqual(app.y, 20 + app.p(364))
            tip = "예상 후속 요청 · 다음 발표는 몇 분인가요?\n" + "긴 설명입니다. " * 70
            app.display(dict(app.task.answer, tip=tip))
            self.root.update()
            app.viewport.yview_moveto(1)
            self.root.update()
            panel = next(child for child in app.feedback.winfo_children() if isinstance(child, tk.Frame))
            text = next(child for child in panel.winfo_children() if isinstance(child, tk.Text))
            self.assertTrue(any(isinstance(w, tk.Scrollbar) and w.winfo_ismapped() for w in panel.winfo_children()))
            self.assertEqual(text.get("1.0", "end-1c"), tip.split("\n")[1])
            self.assertLess(text.yview()[1], 1)
            text.yview_moveto(1)
            self.root.update()
            self.assertAlmostEqual(text.yview()[1], 1, delta=.01)
            self.assertAlmostEqual(app.viewport.yview()[1], 1, delta=.01)
            self.assertFalse(self.errors)
            self.remote.assert_not_called()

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
        topic = app.task.topics[0]
        self.assertEqual(app.profile.skills[topic]["accepted"], 1)
        app.undo()
        app.undo()
        row = Profile.load(app.path).skills[topic]
        self.assertEqual((row["accepted"], row["dismissed"], row["progress"]), (0, 1, 0))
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
        self.assertEqual(Profile.load(app.path).skills["goal"]["independent"], 1)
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

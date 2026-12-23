"""Profiles are synthetic, caller-owned, and never sent to a provider."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

from engine.ghost_ai.demo import sample
from engine.ghost_ai.personalization import (
    analyze_personalized, display_policy, empty_profile, feedback_keys, record, summary,
)
from engine.ghost_ai.protocol import SKILLS


def history(skill, event, count):
    profile = empty_profile()
    for _ in range(count):
        profile = record(profile, skill, event)
    return profile


class ProfileTests(unittest.TestCase):
    def test_immutable_json_profiles_and_isolated_skills(self):
        first = empty_profile()
        self.assertEqual(first, {})
        other = empty_profile()
        for skill in sorted(SKILLS - {"none"}):
            before = deepcopy(first)
            updated = record(first, skill, "accepted")
            self.assertEqual(first, before)
            self.assertIsNot(first, updated)
            first = json.loads(json.dumps(updated, allow_nan=False))
        self.assertEqual(other, {})
        self.assertEqual(set(first), SKILLS - {"none"})
        before = deepcopy(first)
        changed = record(first, "goal", "dismissed")
        self.assertEqual(first, before)
        self.assertEqual(summary(changed)["skills"]["goal"]["acceptanceRate"], 0.5)
        self.assertEqual(summary(changed)["skills"]["format"]["acceptanceRate"], 1.0)

    def test_accepting_alone_is_not_mastery(self):
        profile = history("format", "accepted", 8)
        self.assertEqual(summary(profile)["skills"]["format"]["level"], 1)
        profile = record(profile, "format", "dismissed")
        profile = record(profile, "format", "independent")
        profile = record(profile, "format", "missed")
        self.assertAlmostEqual(summary(profile)["skills"]["format"]["acceptanceRate"], 8 / 9)

    def test_independent_work_and_missed_opportunities(self):
        profile = history("audience", "independent", 8)
        stats = summary(profile)["skills"]["audience"]
        self.assertIsNone(stats["acceptanceRate"])
        self.assertEqual(stats["level"], 5)
        self.assertNotIn("audience", summary(profile)["weaknesses"])
        slipped = record(profile, "audience", "missed")
        self.assertLess(summary(slipped)["skills"]["audience"]["level"], 5)
        self.assertEqual(summary(profile)["skills"]["audience"]["level"], 5)
        weak = history("format", "missed", 2)
        self.assertIn("format", summary(weak)["weaknesses"])
        self.assertEqual(summary(weak)["skills"]["format"]["level"], 1)

    def test_reject_unknown_events_and_non_profile_fields(self):
        for skill, event in (("none", "accepted"), ("fake-skill", "accepted"),
                             ("goal", "text"), ("goal", None), ([], "missed")):
            with self.subTest(skill=skill, event=event), self.assertRaises(ValueError):
                record({}, skill, event)
        invalid = history("goal", "missed", 1)
        invalid["goal"]["draft"] = "synthetic text"
        for profile in (invalid, {"text": "synthetic text"}, {"goal": []}, None, []):
            with self.subTest(profile=profile):
                with self.assertRaises(ValueError):
                    summary(profile)
                with self.assertRaises(ValueError):
                    record(profile, "format", "accepted")


class PersonalizedAnalysisTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        remote = self.enterContext(patch("engine.ghost_ai.provider.complete", return_value=None))
        self.addCleanup(remote.assert_not_called)

    async def test_repeated_weakness_changes_only_relevant_coaching(self):
        req = sample("이 PPT 좀 줄여줘.")
        profile = history("goal", "missed", 2)
        before = deepcopy((req, profile))
        plain = await analyze_personalized(req, empty_profile())
        targeted = await analyze_personalized(req, profile)
        unrelated = await analyze_personalized(req, history("format", "missed", 2))
        self.assertEqual((req, profile), before)
        self.assertEqual(set(targeted), set(
            "requestId draftId revision status question choices suggestionId rewrite tip skill usage".split()))
        self.assertEqual(targeted["status"], "clarify")
        self.assertEqual(targeted["skill"], "goal")
        self.assertNotEqual(targeted["tip"], plain["tip"])
        self.assertEqual(plain["tip"], unrelated["tip"])
        for field in ("question", "choices", "rewrite", "suggestionId", "requestId", "draftId", "revision"):
            self.assertEqual(targeted[field], plain[field])
        self.assertEqual(targeted["usage"]["engine"], "local")
        self.assertEqual(json.loads(json.dumps(targeted)), targeted)

    async def test_hide_automatic_coaching_without_changing_analysis(self):
        req = sample("parse_date 함수의 날짜 오류를 고쳐줘.", "auto")
        profile = history("preserve", "independent", 8)
        result = await analyze_personalized(req, profile)
        self.assertEqual(result["status"], "suggest")
        self.assertEqual(result["skill"], "preserve")
        self.assertTrue(result["rewrite"])
        before = deepcopy(result)
        policy = display_policy(profile, result, "auto")
        self.assertEqual(set(policy), {"show", "level", "opacity"})
        self.assertEqual(policy["level"], 5)
        self.assertIs(policy["show"], False)
        self.assertGreaterEqual(policy["opacity"], 0.0)
        self.assertLessEqual(policy["opacity"], 1.0)
        self.assertIs(display_policy(empty_profile(), result, "auto")["show"], True)
        self.assertEqual(result, before)

    async def test_contact_warning_and_explicit_coaching_remain_visible(self):
        for mode, text, skill, status in (
            ("auto", "연락처 ghost@example.invalid", "context", "tip"),
            ("review", "parse_date 함수의 날짜 오류를 고쳐줘.", "preserve", "suggest"),
            ("ask", "MCP는 언제 쓰면 좋아?", "mcp", "tip"),
        ):
            with self.subTest(mode=mode):
                profile = history(skill, "independent", 8)
                req = sample(text, mode, level=5)
                original = deepcopy(profile)
                result = await analyze_personalized(req, profile)
                self.assertEqual((result["skill"], result["status"]), (skill, status))
                self.assertIs(display_policy(profile, result, mode, level=5)["show"], True)
                self.assertEqual(profile, original)
                self.assertNotIn(text, json.dumps(profile, ensure_ascii=False))

    async def test_specialization_does_not_hide_an_unfamiliar_task(self):
        req = sample("엑셀 지출표 만들어줘", "auto")
        first = await analyze_personalized(req, {})
        self.assertEqual(feedback_keys(first), ("skills/xlsx",))
        profile = history("skills/xlsx", "independent", 8)
        self.assertFalse(display_policy(profile, first, "auto")["show"])
        combo = await analyze_personalized(
            sample("엑셀 지출표를 만들고 인스타 릴스 대본도 써줘", "auto"), profile)
        self.assertEqual(feedback_keys(combo), ("skills/xlsx", "skills/social-media-skills"))
        self.assertTrue(display_policy(profile, combo, "auto")["show"])
        for _ in range(8):
            profile = record(profile, "skills/social-media-skills", "independent")
        self.assertFalse(display_policy(profile, combo, "auto")["show"])
        self.assertEqual(feedback_keys(dict(first, usage={"engine": "remote"})), ("skills",))
        with self.assertRaises(ValueError):
            record(profile, "skills/not-an-id", "independent")

    async def test_semantic_guidance_and_v1_fallback(self):
        req = sample("오픈 전 사전예약 받을 랜딩페이지 만들어줘", "auto")
        topic = "skills/landing-page-design"
        first = await analyze_personalized(req, {})
        self.assertEqual(feedback_keys(first), (topic,))
        generic = history("skills", "independent", 8)
        self.assertFalse(display_policy(generic, first, "auto")["show"])
        self.assertNotEqual((await analyze_personalized(req, generic))["tip"], first["tip"])
        specialized = record(generic, topic, "missed")
        specialized = record(specialized, topic, "missed")
        self.assertTrue(display_policy(specialized, first, "auto")["show"])
        self.assertIn(first["tip"], (await analyze_personalized(req, specialized))["tip"])
        self.assertEqual(summary(record(specialized, topic, "independent"))["weaknesses"], [])

    async def test_avoiding_repetitive_tips_is_not_a_higher_level(self):
        req = sample("parse_date 함수의 날짜 오류를 고쳐줘.", "auto")
        profile = history("preserve", "dismissed", 3)
        result = await analyze_personalized(req, profile)
        self.assertFalse(display_policy(profile, result, "auto")["show"])
        self.assertEqual(summary(profile)["skills"]["preserve"]["level"], 1)
        self.assertTrue(display_policy(profile, result, "review")["show"])
        for _ in range(2):
            profile = record(profile, "preserve", "missed")
        self.assertTrue(display_policy(profile, result, "auto")["show"])

    async def test_level_transitions_and_reset(self):
        profile = empty_profile()
        req = sample("parse_date 함수의 날짜 오류를 고쳐줘.", "auto")
        result = await analyze_personalized(req, profile)
        opacity = []
        for expected in range(1, 6):
            policy = display_policy(profile, result, "auto")
            self.assertEqual(policy["level"], expected)
            self.assertEqual(policy["show"], expected <= 3)
            opacity.append(policy["opacity"])
            for _ in range(2):
                profile = record(profile, "preserve", "independent")
        self.assertTrue(all(a > b for a, b in zip(opacity, opacity[1:])))
        self.assertEqual(display_policy(empty_profile(), result, "auto")["level"], 1)


class ProviderPrivacyTests(unittest.IsolatedAsyncioTestCase):
    async def test_single_call_does_not_include_personalization_data(self):
        req = dict(sample("잘 맞는 모델은 어떻게 고를까?", "ask"), remoteAllowed=True)
        with patch("engine.ghost_ai.provider.complete", return_value=None) as complete:
            await analyze_personalized(req, history("format", "missed", 5))
        complete.assert_awaited_once_with(req["text"], "ask", 1)

"""Synthetic public-snapshot checks. No web request is made by these tests."""
import asyncio
import json
import unittest
from unittest.mock import patch

from engine.ghost_ai.catalog_sync import CATALOG, DATA, parse_detail, parse_index
from engine.ghost_ai.skills import search_skills
from engine.ghost_ai.engine import analyze
from engine.ghost_ai.demo import sample


class SkillIndexTests(unittest.TestCase):
    def test_snapshot_coverage_and_retrieval(self):
        catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
        entries = catalog["skills"]
        ids = [entry["slug"] for entry in entries]
        self.assertEqual(len(entries), catalog["count"])
        self.assertEqual(len(ids), len(set(ids)))
        if catalog["directoryVersion"] == "1.11.0":
            self.assertEqual(len(entries), 209)
        terms = (DATA / "topics.tsv").read_text(encoding="utf-8").splitlines()
        self.assertEqual(sorted(row.split("\t")[0] for row in terms), sorted(ids))
        for row in entries:
            with self.subTest(slug=row["slug"]):
                hit = search_skills(row["slug"], limit=1)[0]
                self.assertEqual(hit["slug"], row["slug"])
                self.assertEqual(search_skills(row["name"], limit=1)[0]["slug"], row["slug"])
                self.assertTrue(hit["url"].endswith("/" + row["slug"]))
                self.assertTrue(hit["source"].startswith("https://github.com/"))
                self.assertTrue(hit["useCase"] and hit["example"])
                self.assertNotIn("installCommand", hit)
                self.assertNotIn("longDescription", hit)

    def test_intents(self):
        for query, slug in [
            ("매주 PPT를 만들어야 돼", "pptx"),
            ("엑셀에 수식 넣고 싶어", "xlsx"),
            ("인스타 릴스 대본 짜는 스킬 추천해줘", "social-media-skills"),
            ("피그마 시안을 리액트 코드로 바꾸는 스킬 찾아줘", "figma-implement-design"),
            ("PDF 5개를 하나로 합치고 싶어", "pdf"),
            ("코덱스에서 PDF 레이아웃 확인해줘", "openai-pdf"),
            ("발표 자료를 만들어 줄 수 있는 스킬은?", "pptx"),
            ("노션에 회의록 자동으로 정리해줘", "notion-knowledge-capture"),
            ("내 코드를 리뷰해 줘", "code-review"),
            ("매주 보고서를 똑같은 형식으로 정리해줘", "skill-creator"),
            ("조별과제 해외 성공 사례 조사할 때 쓸 스킬 추천해줘", "deep-research"),
        ]:
            with self.subTest(query=query):
                self.assertEqual(search_skills(query)[0]["slug"], slug)

    def test_results_are_defensive_copies_and_platforms_explicit(self):
        first = search_skills("xlsx")[0]
        first["platforms"].clear()
        self.assertTrue(search_skills("xlsx")[0]["platforms"])
        matches = search_skills("pdf", platform="codex")
        self.assertTrue(matches)
        self.assertTrue(all("codex" in match["platforms"] for match in matches))
        self.assertEqual(search_skills("xlsx", platform="chatgpt"), [])
        self.assertEqual(search_skills(""), [])
        with self.assertRaises(ValueError):
            search_skills("abc", limit=-1)

    def test_site_changes_do_not_silently_discard_data(self):
        sample_url = "https://agenticskills.io/skills/demo"
        sitemap = "<urlset><url><loc>" + sample_url + "</loc></url></urlset>"
        doc = {
            "@type": "CollectionPage",
            "mainEntity": {
                "numberOfItems": 1,
                "itemListElement": [{"url": sample_url, "name": "Demo"}],
            },
        }

        def index():
            return '1 curated agent skills<script type="application/ld+json">' + json.dumps(doc) + "</script>"

        self.assertEqual(parse_index(index(), sitemap), {"demo": "Demo"})
        with self.assertRaises(ValueError):
            parse_index(index(), sitemap.replace("/demo", "/other"))
        doc["mainEntity"]["itemListElement"] *= 2
        with self.assertRaises(ValueError):
            parse_index(index(), sitemap)
        with self.assertRaises(ValueError):
            parse_detail("<html></html>", "demo", "Demo")

    def test_integration_uses_no_network_or_draft_replacement(self):
        req = sample("엑셀 그래프 자동화에 좋은 스킬 추천해줘.", "ask")
        req["remoteAllowed"] = True
        with patch("engine.ghost_ai.provider.complete") as remote:
            response = asyncio.run(analyze(req))
            self.assertEqual(response["skill"], "skills")
            self.assertIn("/skills/xlsx", response["tip"])
            self.assertEqual(response["status"], "tip")
            self.assertEqual(response["usage"]["engine"], "local")
            self.assertIsNone(response["rewrite"])
            self.assertIsNone(response["suggestionId"])
            req["text"] += " ghost@example.invalid"
            self.assertEqual(asyncio.run(analyze(req))["skill"], "context")
            remote.assert_not_called()

    def test_preserve_original_flow(self):
        cases = [("이 PPT 좀 줄여줘.", "auto", "clarify"),
                 ("슬라이드 내용은 유지하고 발표 대본에서 반복 설명을 덜어 발표 시간을 줄여줘.", "auto", "pass"),
                 ("MCP는 언제 쓰면 좋아?", "ask", "tip")]
        for text, mode, status in cases:
            reply = asyncio.run(analyze(sample(text, mode)))
            self.assertEqual(reply["status"], status)
            self.assertNotEqual(reply["skill"], "skills")

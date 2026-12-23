import asyncio
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from engine.ghost_ai import retrieval
from engine.ghost_ai.demo import sample
from engine.ghost_ai.engine import analyze


class RetrievalTests(unittest.TestCase):
    def test_all_labels_and_related_intents(self):
        lessons, _, _, basis, _, _ = retrieval.load()
        self.assertEqual(len(lessons),209)
        self.assertEqual(len(basis[0]),96)
        for text,slug in [("구글 시트에 회비 안 낸 사람 찾게 만들어줘","xlsx"),
                          ("발표 자료 그래프 예쁘게 다듬어줘","pptx"),
                          ("사전예약 랜딩페이지 만들어줘","landing-page-design")]:
            self.assertEqual(retrieval.hints(text)[0].slug,slug)
        self.assertEqual(retrieval.hints("눈이 와서 참 좋다"),[])
        self.assertEqual(retrieval.hints("일" * 16000),[])

    def test_use_specific_evidence(self):
        for text,target in [("엑셀로 동아리 회비 미납자 확인할 표 만들어줘","납부"),
                            ("오픈 전 사전예약 받을 랜딩페이지 만들어줘","절차"),
                            ("라이벌 서비스 구독료 비교해줘","이용 기간")]:
            out=asyncio.run(analyze(sample(text)))
            self.assertEqual(out["usage"]["model"],retrieval.VERSION)
            self.assertIn(target,out["rewrite"])
            self.assertEqual(asyncio.run(analyze(sample(out["rewrite"])))["status"],"pass")

    def test_missing_and_invalid_embeddings_fall_back(self):
        with TemporaryDirectory() as tmp, patch.object(retrieval,"INDEX",Path(tmp)/"index"):
            self.addCleanup(retrieval.load.cache_clear)
            for invalid in (None,"{}",'{"version":"stale"}'):
                if invalid:
                    retrieval.INDEX.write_text(invalid)
                retrieval.load.cache_clear()
                self.assertEqual(retrieval.hints("회비 장부"),[])
                self.assertEqual(asyncio.run(analyze(sample("이 PPT 좀 줄여줘.")))["status"],"clarify")

"""Step 2. Verify unique synthetic samples, grouping and task-specific edits."""
from collections import Counter
import unittest

from engine.ghost_ai import augmentation, skill_edits as edits


class ExpansionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lessons, _ = edits.corpus()

    def test_counts_and_training_targets(self):
        self.assertEqual(augmentation.validate(self.lessons), 10_450)
        counts = Counter((e.slug, e.addition) for e in augmentation.samples(self.lessons))
        self.assertEqual(len(counts), 209 * 5)
        self.assertEqual(set(counts.values()), {10})
        for lesson in self.lessons:
            self.assertEqual(len(lesson.variants), 4)
            self.assertEqual(len({why for _, _, why in lesson.options()}), 5)

    def test_holdout_excludes_entire_paraphrase_family(self):
        for fold in (0, 1):
            train = {e.text for e in augmentation.samples(self.lessons, fold)}
            test = {e.text for e in augmentation.samples(self.lessons) if e.family == fold}
            self.assertEqual(len(test), 209 * 5)
            self.assertFalse(test & train)
            self.assertEqual(len(train | test), 10450)

    def test_alternate_edits_are_reachable(self):
        n = good = 0
        lessons, idf, _, _ = edits.load()
        for item in lessons:
            if not item.enabled:
                continue
            for seed, addition, _ in item.variants:
                n += 1
                good += edits.variant(seed.casefold(), item, idf).addition == addition
        self.assertGreater(good / n, .90)

"""Reproducible, offline supervised training. No requests or user history as input."""
import argparse
from collections import Counter, defaultdict
from dataclasses import replace
import json
import math
from random import Random

from . import augmentation, skill_edits as edits, skills


def examples(lessons, held_out=None):
    """Train only on curated drafts and labels. Keep complete topic examples out."""
    topics = {}
    for line in (edits.DATA / "topics.tsv").read_text(encoding="utf-8").splitlines():
        slug, title, terms, _ = line.split("\t")
        if slug in topics:
            raise ValueError("Duplicate topic")
        topics[slug] = (title, terms)
    aliases = Counter(phrase for _, terms in topics.values() for phrase in terms.split("|"))
    for index, lesson in enumerate(lessons):
        title, terms = topics.pop(lesson.slug)
        yield index, f"{lesson.name} {title} {terms}"
        yield index, title
        # A common term shared by several tasks is not a reliable label on its own.
        for term in dict.fromkeys([*terms.split("|"), *skills._SHORTCUTS.get(lesson.slug, ())]):
            if aliases[term] <= 1 and edits.features(term):
                yield index, term
        for ex in augmentation.samples((lesson,), held_out):
            yield index, ex.text
    if topics:
        raise ValueError("Unmatched topics")


def fit_edits(lessons, held_out=None):
    """Sparse multiclass passive-aggressive updates with a zero-score abstention."""
    rows = [(i, text, tuple(edits.features(text))) for i, text in examples(lessons, held_out)]
    labels = defaultdict(set)
    for i, _, keys in rows:
        labels[keys].add(i)
    # Some search phrases collapse to identical stems with different labels.
    # Deduplicate equivalent feature vectors after augmentation so inflection
    # counts don't overwhelm the specialist vocabulary.
    distinct = dict.fromkeys((i, keys) for i, _, keys in rows if keys and len(labels[keys]) == 1)
    df = Counter(w for _, keys in distinct for w in keys)
    idf = {w: round(math.log((len(distinct) + 1) / (n + 1)), 5) for w, n in df.items()}
    data = []
    for label, keys in distinct:
        norm = math.sqrt(sum(idf[w] ** 2 for w in keys))
        data.append((label, {w: idf[w] / norm for w in keys}))
    weights = {word: defaultdict(float) for word in idf}
    rng = Random(14)
    for _ in range(6):
        rng.shuffle(data)
        for label, x in data:
            scores = edits.scores_for(x, weights)
            own = scores.pop(label, 0.0)
            best = max(scores, key=scores.get, default=None)
            if scores.get(best, 0) <= 0:
                best = None
            loss = 1.0 - own + scores.get(best, 0.0)
            if loss <= 1e-5:
                continue
            # Unit-length vector, update both labels only for a competing edit.
            step = min(1.0, loss / (2 if best is not None else 1))
            for word, value in x.items():
                weights[word][label] += step * value
                if best is not None:
                    weights[word][best] -= step * value
    return idf, {w: {k: round(v, 5) for k, v in row.items() if abs(v) >= 0.0001}
                 for w, row in weights.items()}


def fit_gate(lessons, held_out=None):
    """Logistic regression on incomplete drafts vs their completed counterparts."""
    pairs = []
    complete = {}
    for line in (edits.DATA / "topics.tsv").read_text(encoding="utf-8").splitlines():
        slug, _, _, text = line.split("\t")
        complete[slug] = text
    for lesson in lessons:
        pairs.append((edits.edit_features(complete[lesson.slug], lesson.addition), 0))
        for ex in augmentation.samples((lesson,), held_out):
            pairs.append((edits.edit_features(ex.text, ex.addition), 1))
            pairs.append((edits.edit_features(ex.text + "\n" + ex.addition, ex.addition), 0))
    weights = [0.0] * len(pairs[0][0])
    rng = Random(23)
    for epoch in range(6):
        rng.shuffle(pairs)
        for x, y in pairs:
            z = sum(a * b for a, b in zip(x, weights))
            delta = (y - 1 / (1 + math.exp(-z))) * 0.08 / (1 + epoch * 0.1)
            for j, v in enumerate(x):
                weights[j] += delta * v
    return [round(v, 6) for v in weights]


def train():
    lessons, digest = edits.corpus()
    idf, weights = fit_edits(lessons)
    return {
        "version": edits.VERSION, "digest": digest, "skills": len(lessons),
        "drafts": augmentation.validate(lessons),
        "gate": fit_gate(lessons),
        "features": {w: [idf[w], weights[w]] for w in sorted(idf)},
    }


def evaluate():
    """Two folds, hold out one draft per skill and rebuild both models each time."""
    lessons, _ = edits.corpus()
    hits = completed = accepted = correct = total = baseline = raw = 0
    novel = novel_hits = 0
    for fold in (0, 1):
        idf, weights = fit_edits(lessons, fold)
        gate = fit_gate(lessons, fold)
        seen = {tuple(edits.features(t)) for _, t in examples(lessons, fold)}
        # The lexical guard must also see only the training fold.
        visible = [replace(item, drafts=(item.drafts[1 - fold],)) for item in lessons]
        model = (visible, idf, weights, gate)
        for i, lesson in enumerate(lessons):
            text = lesson.drafts[fold].casefold()
            ranking, evidence = edits.predict(text, model)
            learned = edits.rank(edits.vector(text, idf), weights)
            baseline += next(iter(evidence), None) == lesson.slug
            raw += bool(learned and learned[0][0] == i)
            total += 1
            hit = bool(ranking and ranking[0][0] == i)
            hits += hit
            if tuple(edits.features(text)) not in seen:
                novel += 1
                novel_hits += hit
            selected = edits.select(text, "review", model)
            if selected:
                accepted += 1
                correct += selected.slug == lesson.slug
            edited = text + "\n" + lesson.addition
            completed += edits.edit_score(edited, lesson, gate) < 1
    return {"heldOut": total, "searchOnly": baseline, "classifierOnly": raw, "top1": hits, "selected": accepted,
            "correctSelections": correct, "gateSkippedCompleted": completed,
            "withoutExactFeatures": novel, "top1WithoutExactFeatures": novel_hits}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evaluate", action="store_true", help="also run two-fold validation")
    parser.add_argument("--export", action="store_true", help="write the synthetic TSV under engine/.local")
    parser.add_argument("--check", action="store_true", help="verify shipped weights without writing")
    args = parser.parse_args()
    model = train()
    # One line per feature keeps weight changes readable in Git.
    rows = model.pop("features")

    def dump(x):
        return json.dumps(x, ensure_ascii=False, sort_keys=True, separators=(",", ":"))

    payload = dump(model)[:-1] + ',\n"features":{\n'
    payload += ",\n".join(dump(k) + ":" + dump(v) for k, v in rows.items()) + "\n}}\n"
    if args.check:
        if edits.MODEL.read_text(encoding="utf-8") != payload:
            raise SystemExit("Skill policy is stale. Retrain before packaging.")
    else:
        temp = edits.MODEL.with_suffix(".json.tmp")
        temp.write_text(payload, encoding="utf-8", newline="\n")
        temp.replace(edits.MODEL)
    print(f"{model['skills']} skills, {model['drafts']} drafts, {len(rows)} features")
    if args.export:
        print(augmentation.export(edits.corpus()[0]))
    if args.evaluate:
        print(json.dumps(evaluate(), sort_keys=True))


if __name__ == "__main__":
    main()

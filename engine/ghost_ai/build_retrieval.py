"""Rebuild the offline retrieval matrix using NumPy (build only)."""
import json
import numpy as np

from . import retrieval, skill_edits


def build():
    lessons, digest = skill_edits.corpus()
    rows, idf = retrieval.matrix(lessons)
    order = {w:j for j,w in enumerate(sorted(idf))}
    matrix = np.zeros((len(rows),len(order)))
    for i,row in enumerate(rows):
        for word,v in row.items():
            matrix[i,order[word]] = v
    values, u = np.linalg.eigh(matrix @ matrix.T)
    basis = u[:,::-1][:,:96]
    # Stabilise eigenvector signs and cosine normalisers for the portable build.
    basis *= np.sign(basis[np.argmax(abs(basis),axis=0), np.arange(96)])
    scale = np.sqrt(np.maximum(values[::-1][:96],0))
    lengths = np.linalg.norm(basis * scale, axis=1)
    # scaled document = U_i / ||U_i S||, query dot product = q A.T U.
    return {"version":retrieval.VERSION,"digest":digest,"labels":[l.slug for l in lessons],
            "basis":basis.round(7).tolist(), "norm":lengths.round(7).tolist(),
            "scale":scale.round(7).tolist()}


if __name__ == "__main__":
    retrieval.INDEX.write_text(json.dumps(build(),separators=(",",":"))+"\n",encoding="utf8")

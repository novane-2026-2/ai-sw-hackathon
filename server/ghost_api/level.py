"""숙련도 산식. 문서: server/README.md '숙련도 산식'."""

from collections.abc import Sequence

WINDOW = 20  # 최근에 결과가 나온 서로 다른 초안 수
MIN_SAMPLE = 5
# (레벨, 필요한 독립 작성 초안 수, 필요한 독립 작성 비율)
THRESHOLDS = ((5, 15, 0.80), (4, 10, 0.65), (3, 6, 0.50), (2, 3, 0.30))


def compute_level(outcomes: Sequence[bool]) -> int:
    """outcomes: 초안별 결과를 오래된 순으로. True=독립 작성, False=제안을 적용하거나 복사."""
    recent = outcomes[-WINDOW:]
    if len(recent) < MIN_SAMPLE:
        return 1
    independent = sum(recent)
    for level, count, rate in THRESHOLDS:
        if independent >= count and independent / len(recent) >= rate:
            return level
    return 1

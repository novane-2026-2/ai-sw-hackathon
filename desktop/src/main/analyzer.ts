import type { AnalyzeRequest, Analysis, Failure, GhostEvent, Stats } from '../contract'

/** 분석기. 실패는 AnalyzeError(Failure) 로 던진다. */
export interface Analyzer {
  analyze(req: AnalyzeRequest, signal?: AbortSignal): Promise<Analysis>
  advise?(req: AnalyzeRequest, signal?: AbortSignal): Promise<Analysis>
}

/** 서버 기록(이벤트·통계·삭제). 원문은 넘기지 않는다. 실패는 AnalyzeError(Failure) 로 던진다. */
export interface HistoryPort {
  sendEvent(e: GhostEvent): Promise<void>
  stats(): Promise<Stats>
  clearHistory(): Promise<void>
}

export class AnalyzeError extends Error {
  constructor(readonly failure: Failure) {
    super(failure.code)
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new AnalyzeError({ code: 'CANCELLED', message: '분석을 취소했습니다.', retryable: true }))
    }, { once: true })
  })

/**
 * dev:demo 전용 가짜 분석기. 서버·엔진 없이 공유 인수 테스트 흐름을 재현한다.
 * usage.engine='mock', basis='none' 으로 실제 분석과 섞이지 않게 표시한다.
 */
export class MockAnalyzer implements Analyzer {
  calls = 0
  constructor(private readonly delayMs = 300) {}

  async analyze(req: AnalyzeRequest, signal?: AbortSignal): Promise<Analysis> {
    this.calls++
    const t0 = Date.now()
    if (this.delayMs > 0) await sleep(this.delayMs, signal)
    const base = {
      requestId: req.requestId,
      draftId: req.draftId,
      revision: req.revision,
      usage: { engine: 'mock' as const, model: 'ghost-demo-mock', inputTokens: null, outputTokens: null, basis: 'none' as const, latencyMs: Date.now() - t0 },
    }
    const none = { question: null, choices: [], suggestionId: null, rewrite: null }
    const text = req.text

    if (req.mode === 'ask') {
      const mcp = /mcp/i.test(text)
      if (!mcp && /모델/.test(text)) {
        return {
          ...base, ...none, status: 'tip', skill: 'model',
          tip: '(데모) 단순한 문장 정리는 빠른 모델부터, 여러 조건을 비교하는 일은 추론에 강한 모델부터 시험해 보세요.',
        }
      }
      return {
        ...base, ...none, status: 'tip', skill: mcp ? 'mcp' : 'automation',
        tip: mcp
          ? '(데모) MCP는 AI가 파일·캘린더·사내 문서 같은 외부 도구를 직접 읽고 쓰게 할 때 좋아요. 예: "내 드라이브의 회의록 3개를 요약해 줘".'
          : '(데모) 반복 업무는 한 번 쓴 좋은 프롬프트를 저장해 두고 바꿀 부분만 고쳐 쓰면 좋아요.',
      }
    }

    if (/(ppt|슬라이드|발표\s*자료)/i.test(text) && /(줄여|짧게|축약|압축)/.test(text)) {
      const rewrites: Record<string, string> = {
        body: '슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘.',
        slides: '각 장의 핵심 내용은 유지하고 합칠 수 있는 장을 합쳐 슬라이드 수를 줄여줘. 수치와 출처는 그대로 남겨줘.',
        time: '슬라이드 순서는 유지하고 장마다 발표에서 꼭 말할 핵심만 남겨 발표 시간을 줄여줘. 수치와 출처는 그대로 남겨줘.',
      }
      const rewrite = req.choiceId !== null ? rewrites[req.choiceId] : undefined
      if (rewrite === undefined) {
        // 첫 요청이거나 모르는 선택지면 의도를 지어내지 않고 다시 묻는다.
        return {
          ...base, suggestionId: null, rewrite: null, status: 'clarify', skill: 'goal',
          question: 'PPT에서 뭘 줄일까?',
          choices: [{ id: 'slides', label: '슬라이드 수' }, { id: 'body', label: '장당 글자 수' }, { id: 'time', label: '발표 시간' }],
          tip: '(데모) 무엇을 줄일지 정하면 AI가 엉뚱한 부분을 자르지 않아요.',
        }
      }
      return {
        ...base, question: null, choices: [], status: 'suggest', skill: 'preserve',
        suggestionId: `sug-${req.requestId}`, rewrite,
        tip: '(데모) 바꿀 부분과 지킬 부분을 같이 쓰면 AI가 필요한 곳만 고쳐서 다시 물어볼 일이 줄어요.',
      }
    }

    // 대상·분량·형식이 이미 있는 요청은 통과.
    if (/(\d+|한|두|세|네|다섯)\s*(문장|줄|자|단어|개)/.test(text) && codeLen(text) >= 15) {
      return { ...base, ...none, status: 'pass', skill: 'none', tip: '' }
    }

    if (codeLen(text.trim()) < 6) {
      return { ...base, ...none, status: 'tip', skill: 'goal', tip: '(데모) 무엇을 원하는지 한두 문장으로 더 적어 보세요.' }
    }

    // 그 밖: 원문은 그대로 두고 확인 질문 요청만 덧붙인다(수치·사실을 지어내지 않음).
    return {
      ...base, question: null, choices: [], status: 'suggest', skill: 'context',
      suggestionId: `sug-${req.requestId}`,
      rewrite: `${text.replace(/\s+$/u, '')}\n\n답하기 전에 목적·대상·형식 중 모호한 점이 있으면 먼저 하나만 질문해 줘.`,
      tip: '(데모) AI가 먼저 확인 질문을 하게 하면 엉뚱한 답을 받고 다시 묻는 일이 줄어요.',
    }
  }
}

function codeLen(s: string): number {
  let n = 0
  for (const _ of s) n++
  return n
}

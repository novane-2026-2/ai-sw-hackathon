// 테스트 공용 도구. 실제 OS·Chrome 을 건드리지 않는다.
import type { Snapshot } from '../src/contract'
import { MockAnalyzer, type Analyzer } from '../src/main/analyzer'
import { Session } from '../src/main/session'
import { FakeTarget } from '../src/main/target'

export const PPT = '이 PPT 좀 줄여줘.'
export const BODY_REWRITE = '슬라이드 수와 순서를 유지하고 각 장의 본문만 핵심 문장 위주로 짧게 줄여줘. 수치와 출처는 그대로 남겨줘.'

export function setup(opts: { text?: string; canApply?: boolean; analyzer?: Analyzer | null; placeholder?: string } = {}) {
  const target = new FakeTarget()
  target.addField({ id: 'composer', text: opts.text ?? PPT, canApply: opts.canApply ?? true, placeholder: opts.placeholder ?? '무엇이든 요청하세요' })
  target.addField({ id: 'other', text: '다른 입력창 글', canApply: true })
  target.focus('composer')
  const copied: string[] = []
  let n = 0
  let clock = 0
  const analyzer = opts.analyzer === undefined ? new MockAnalyzer(0) : opts.analyzer
  const session = new Session({
    target, analyzer, connection: 'demo',
    clipboard: { writeText: (t) => copied.push(t) },
    newId: (p) => `${p}-${++n}`,
    now: () => clock,
  })
  const advance = (ms: number) => { clock += ms }
  return { target, session, copied, advance, analyzer }
}

export async function pollAndSettle(session: Session): Promise<Snapshot> {
  await session.poll()
  await session.settle()
  return session.getState()
}

export async function run(session: Session, cmd: Parameters<Session['command']>[0]) {
  const r = await session.command(cmd)
  await session.settle()
  return { receipt: r, state: session.getState() }
}

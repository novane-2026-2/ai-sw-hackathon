// Claude 앱에 보이는 /context 결과의 토큰 수를 새 초안마다 한 번 읽어 화면에 알려 준다(이사 권유용).
//
//  - 글 읽기·Allow·되돌리기와 다른 도우미 프로세스를 쓴다. 이 프로세스가 느리거나 죽어도 초안과 적용에는 영향이 없다.
//  - 30초에 한 번까지만 읽는다. 기다리는 동안에는 pending 으로 두고, 같은 초안이 남아 있으면 그때 읽는다.
//  - 숫자와 상태만 다룬다. 대화 글은 도우미 밖으로 나오지 않고, 어디에도 저장하지 않는다. /context 를 대신 보내지 않는다.
//  - 값은 초안 번호에 묶는다. 그 초안이 끝난 뒤 온 응답은 버린다.
import { randomBytes } from 'node:crypto'
import type { HelperClient } from './helperClient'
import type { PlaceId } from './target'

export type UsageRead = {
  state: 'latest' | 'earlier' | 'unknown' | 'notfound'
  used: number | null
  max: number | null
  messages: number | null
  conversation: number | null // 이번 실행에서만 쓰는 대화 번호(주소 아님)
}
/** 화면으로 보내는 값. pending 은 읽는 중이거나 차례를 기다리는 중. */
export type Usage = Omit<UsageRead, 'state'> & { draftId: string; state: UsageRead['state'] | 'pending' }

export interface UsageReader {
  /** null = 읽기 실패 */
  read(): Promise<UsageRead | null>
  dispose(): void
}

export const USAGE_GAP_MS = 30_000
const SETTLE_MS = 500
const BUSY_RETRY_MS = 500
const EMPTY = { used: null, max: null, messages: null, conversation: null }

/** command: "/" 로 시작하는 명령을 쓰는 중. /context 를 치는 동안 읽으면 정작 그 결과를 30초 동안 못 읽는다. */
export type UsageDraft = { draftId: string; place: PlaceId; command: boolean }

export type UsageWatchDeps = {
  reader: UsageReader
  onChange: (u: Usage | null) => void
  /** 적용·되돌리기 중이면 true. 그동안에는 읽기를 시작하지 않는다. */
  busy?: () => boolean
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}

export class UsageWatch {
  private draft: UsageDraft | null = null
  private value: Usage | null = null
  private timer: unknown = null
  private reading = false
  private disposed = false
  private lastAt = -Infinity

  constructor(private readonly deps: UsageWatchDeps) {}

  current(): Usage | null {
    return this.value
  }

  /** 상태가 바뀔 때마다 부른다. 여기서는 예약만 하고 기다리지 않는다. */
  update(draft: UsageDraft | null, wanted: boolean): void {
    if (this.disposed) return
    const next = wanted && draft?.place === 'claude-app' ? draft : null
    const same = next !== null && next.draftId === this.draft?.draftId
    this.draft = next
    if (!same) this.set(next && { ...EMPTY, draftId: next.draftId, state: 'pending' })
    this.schedule()
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
    this.draft = null
    this.deps.reader.dispose()
  }

  private schedule(): void {
    if (this.disposed || this.reading) return
    if (!this.draft || this.draft.command || this.value?.state !== 'pending') return this.cancel()
    if (this.timer === null) this.wait(Math.max(0, this.lastAt + USAGE_GAP_MS - this.now()))
  }

  private wait(ms: number): void {
    this.timer = (this.deps.setTimer ?? setTimeout)(() => {
      this.timer = null
      void this.read()
    }, ms)
  }

  private async read(): Promise<void> {
    const draftId = this.draft?.draftId
    if (this.disposed || this.reading || draftId === undefined) return
    if (this.deps.busy?.()) return this.wait(BUSY_RETRY_MS)
    this.reading = true
    this.lastAt = this.now()
    const r = await this.deps.reader.read().catch(() => null)
    // 읽는 사이 다른 대화로 옮겼는데 초안 읽기가 아직 모를 수 있다. 두 번 더 읽힐 때까지 기다렸다가 같은 초안인지 본다.
    if (r && !this.disposed) await new Promise<void>((done) => { (this.deps.setTimer ?? setTimeout)(done, SETTLE_MS) })
    this.reading = false
    if (this.disposed) return
    if (this.draft?.draftId === draftId && this.value?.state === 'pending') {
      this.set({ ...(r ?? { ...EMPTY, state: 'unknown' as const }), draftId })
    }
    this.schedule() // 그사이 새 초안이 시작됐으면 그 차례를 잡는다
  }

  private set(v: Usage | null): void {
    if (v === null && this.value === null) return
    this.value = v
    this.deps.onChange(v)
  }

  private cancel(): void {
    if (this.timer !== null) (this.deps.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout)))(this.timer)
    this.timer = null
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }
}

/** 토큰 읽기 전용 도우미. 처음 읽을 때 띄우고, 응답이 없으면 끝낸 뒤 다음 차례에 새로 띄운다. */
export class HelperUsageReader implements UsageReader {
  private client: HelperClient | null = null
  private readonly salt = randomBytes(16).toString('hex')
  private disposed = false

  constructor(private readonly make: () => HelperClient) {}

  async read(): Promise<UsageRead | null> {
    if (this.disposed) return null
    if (!this.client?.alive) {
      this.client = this.make()
      this.client.start()
    }
    const client = this.client
    const r = await client.usage(this.salt)
    if (r.ok) return r.usage
    if (r.code === 'UNAVAILABLE' && this.client === client) {
      client.dispose(true)
      this.client = null
    }
    return null
  }

  dispose(): void {
    this.disposed = true
    this.client?.dispose(true) // 읽기만 하는 프로세스라 바로 끝내도 된다
    this.client = null
  }
}

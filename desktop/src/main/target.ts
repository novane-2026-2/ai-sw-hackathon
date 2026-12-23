// 입력창 대상(OS 쪽)과 main 사이의 경계.
// 실제 구현은 HelperClient(Windows UIA 도우미), 시험 대역은 FakeTarget 이다.

import type { Platform } from '../contract'

/** 화면에 보여 줄 적용 위치. 이름은 uia-helper/Targets.cs 의 목록과 같다. */
export const PLACES = {
  'chatgpt-web': 'ChatGPT', 'claude-web': 'Claude', 'chatgpt-app': 'ChatGPT 앱', 'claude-app': 'Claude 앱',
} as const
export type PlaceId = keyof typeof PLACES
export const isPlaceId = (v: unknown): v is PlaceId => typeof v === 'string' && Object.prototype.hasOwnProperty.call(PLACES, v)

export type TargetFailCode =
  | 'NOT_TARGET'      // 지금 포커스가 허용 입력창이 아님
  | 'READ_FAILED'     // 입력창은 맞지만 읽기 실패(빈 글과 다름)
  | 'TARGET_CHANGED'  // 원래 입력창에 포커스가 없음 / 주소 바뀜 / 요소 사라짐
  | 'STALE'           // 내용이 기대와 다름
  | 'COPY_ONLY'       // 직접 쓰기 불가
  | 'WRITE_FAILED'    // 입력창이 쓰기를 거부
  | 'UNAVAILABLE'     // 도우미가 없거나 응답 없음
  | 'BAD_REQUEST'
  | 'INTERNAL'

/** 입력창에 붙은 첨부의 종류별 수. 파일 이름과 내용은 없다. null 은 "모름"이고 "없음"과 다르다. */
export type Attachments = { image: number; pdf: number; other: number }

export type TargetFailure = { ok: false; code: TargetFailCode; message: string }

export type CaptureResult =
  | {
      ok: true
      targetId: string
      place: PlaceId        // 어느 앱의 입력창인지
      platform: Platform    // 어느 서비스의 입력창인지
      text: string          // 논리 글(안내 문구만 보이면 "")
      empty: boolean
      placeholder: boolean  // 안내 문구를 읽어서 빈 글로 본 경우
      canApply: boolean
      composing: boolean | null // null = 알 수 없음
      attachments: Attachments | null
    }
  | TargetFailure

export type WriteResult =
  | { ok: true; matched: boolean; text: string | null; undoId: string }
  | TargetFailure

export type UndoResult =
  | { ok: true; matched: boolean; text: string | null }
  | TargetFailure

export interface TargetPort {
  capture(): Promise<CaptureResult>
  write(targetId: string, expect: string, to: string): Promise<WriteResult>
  undo(undoId: string): Promise<UndoResult>
  release(targetId: string): void
  dispose(): void
}

// ---- 시험 대역 ------------------------------------------------------------
// 실제 OS 를 건드리지 않고 "포커스된 입력창 하나"를 흉내 낸다. 도우미와 같은 규칙을 따른다:
// 같은 입력창에 포커스 + 내용 = expect 일 때만 쓰고, undo 는 한 번만 성공한다.

export type FakeField = { id: string; text: string; canApply: boolean; placeholder?: string; place?: PlaceId; attachments?: Attachments | null }

export class FakeTarget implements TargetPort {
  private fields = new Map<string, FakeField>()
  private focusedId: string | null = null
  private undos = new Map<string, { targetId: string; applied: string; original: string; done: boolean }>()
  private nextUndo = 1
  writes = 0
  composing: boolean | null = null
  /** 다음 write 직전에 실행(확인과 쓰기 사이에 사용자가 끼어드는 상황 흉내). */
  beforeWrite: (() => void) | null = null
  /** 쓴 결과를 바꿔 "쓴 뒤 읽은 값이 다름" 상황을 흉내. */
  mangle: ((to: string) => string) | null = null
  available = true

  addField(field: FakeField): void {
    this.fields.set(field.id, { ...field })
  }

  focus(id: string | null): void {
    this.focusedId = id
  }

  type(id: string, text: string): void {
    const f = this.fields.get(id)
    if (!f) throw new Error('no field')
    f.text = text
  }

  attach(id: string, attachments: Attachments | null): void {
    const f = this.fields.get(id)
    if (!f) throw new Error('no field')
    f.attachments = attachments
  }

  textOf(id: string): string {
    const f = this.fields.get(id)
    if (!f) throw new Error('no field')
    return f.text
  }

  async capture(): Promise<CaptureResult> {
    if (!this.available) return { ok: false, code: 'UNAVAILABLE', message: '도우미 없음(시험)' }
    const f = this.focusedId ? this.fields.get(this.focusedId) : undefined
    if (!f) return { ok: false, code: 'NOT_TARGET', message: '허용 입력창이 아님(시험)' }
    const shown = f.text === '' && f.placeholder ? f.placeholder : f.text
    const isPlaceholder = f.placeholder !== undefined && shown === f.placeholder
    const logical = isPlaceholder ? '' : shown
    return {
      ok: true,
      targetId: f.id,
      place: f.place ?? 'chatgpt-web',
      platform: f.place?.startsWith('claude') ? 'claude' : 'chatgpt',
      text: logical,
      empty: logical.trim() === '',
      placeholder: isPlaceholder,
      canApply: f.canApply,
      composing: this.composing,
      attachments: f.attachments ?? null,
    }
  }

  async write(targetId: string, expect: string, to: string): Promise<WriteResult> {
    if (!this.available) return { ok: false, code: 'UNAVAILABLE', message: '도우미 없음(시험)' }
    const f = this.fields.get(targetId)
    if (!f || this.focusedId !== targetId) return { ok: false, code: 'TARGET_CHANGED', message: '포커스가 원래 입력창에 없음(시험)' }
    if (!f.canApply) return { ok: false, code: 'COPY_ONLY', message: '직접 쓰기 불가(시험)' }
    this.beforeWrite?.()
    this.beforeWrite = null
    if (f.text !== expect) return { ok: false, code: 'STALE', message: '내용이 바뀜(시험)' }
    f.text = this.mangle ? this.mangle(to) : to
    this.writes++
    const undoId = `u${this.nextUndo++}`
    this.undos.set(undoId, { targetId, applied: f.text, original: expect, done: false })
    return { ok: true, matched: f.text === to, text: f.text, undoId }
  }

  async undo(undoId: string): Promise<UndoResult> {
    const u = this.undos.get(undoId)
    if (!u || u.done) return { ok: false, code: 'STALE', message: '되돌릴 것 없음(시험)' }
    const f = this.fields.get(u.targetId)
    if (!f || this.focusedId !== u.targetId) return { ok: false, code: 'TARGET_CHANGED', message: '포커스 없음(시험)' }
    if (f.text !== u.applied) {
      u.done = true
      return { ok: false, code: 'STALE', message: '내용이 바뀜(시험)' }
    }
    f.text = u.original
    this.writes++
    u.done = true
    return { ok: true, matched: true, text: f.text }
  }

  release(): void {}
  dispose(): void {}
}

/** 도우미를 찾지 못했을 때. 몰래 다른 방식으로 바꾸지 않고 "없음"을 그대로 알린다. */
export class UnavailableTarget implements TargetPort {
  constructor(private readonly reason: string) {}
  async capture(): Promise<CaptureResult> {
    return { ok: false, code: 'UNAVAILABLE', message: this.reason }
  }
  async write(): Promise<WriteResult> {
    return { ok: false, code: 'UNAVAILABLE', message: this.reason }
  }
  async undo(): Promise<UndoResult> {
    return { ok: false, code: 'UNAVAILABLE', message: this.reason }
  }
  release(): void {}
  dispose(): void {}
}

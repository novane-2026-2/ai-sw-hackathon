// renderer 에서 온 명령과 분석기에서 온 응답을 main 에서 검증한다.
// 정해진 키 외의 값(예: apply 에 끼워 넣은 새 문자열)은 받지 않는다.
import type { AnalyzeRequest, Analysis, Command, Failure, Panel, Settings, Skill, Stats } from '../contract'

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const hasExactly = (o: Obj, keys: readonly string[]): boolean => {
  const k = Object.keys(o)
  return k.length === keys.length && keys.every((x) => Object.prototype.hasOwnProperty.call(o, x))
}
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128
const isRevision = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isUint = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

export const codePoints = (s: string): number => {
  let n = 0
  for (const _ of s) n++
  return n
}

export const MAX_TEXT = 16000
const PANELS: readonly Panel[] = ['overlay', 'dashboard', 'settings', 'onboarding']
const SKILLS: readonly Skill[] = ['none', 'goal', 'audience', 'format', 'constraints', 'preserve', 'concision', 'context', 'model', 'mcp', 'skills', 'search', 'automation']

export function fail(code: Failure['code'], message: string, retryable = false): Failure {
  return { code, message, retryable }
}

function parseSettings(v: unknown): Settings | null {
  if (!isObj(v) || !hasExactly(v, ['paused', 'showHints', 'startAtLogin', 'autoLocal'])) return null
  const { paused, showHints, startAtLogin, autoLocal } = v
  if (!isBool(paused) || !isBool(showHints) || !isBool(startAtLogin) || !isBool(autoLocal)) return null
  return { paused, showHints, startAtLogin, autoLocal }
}

export function parseCommand(raw: unknown): Command | null {
  if (!isObj(raw) || typeof raw['type'] !== 'string') return null
  const o = raw
  switch (o['type']) {
    case 'review':
      if (!hasExactly(o, ['type', 'draftId', 'revision', 'choiceId', 'remote'])) return null
      if (!isId(o['draftId']) || !isRevision(o['revision']) || !isBool(o['remote'])) return null
      if (!(o['choiceId'] === null || isId(o['choiceId']))) return null
      return { type: 'review', draftId: o['draftId'], revision: o['revision'], choiceId: o['choiceId'], remote: o['remote'] }
    case 'ask':
      if (!hasExactly(o, ['type', 'text', 'remote']) || typeof o['text'] !== 'string' || !isBool(o['remote'])) return null
      return { type: 'ask', text: o['text'], remote: o['remote'] }
    case 'manual':
      if (!hasExactly(o, ['type', 'text']) || typeof o['text'] !== 'string') return null
      return { type: 'manual', text: o['text'] }
    case 'apply':
    case 'copy':
      if (!hasExactly(o, ['type', 'suggestionId', 'draftId', 'revision'])) return null
      if (!isId(o['suggestionId']) || !isId(o['draftId']) || !isRevision(o['revision'])) return null
      return { type: o['type'], suggestionId: o['suggestionId'], draftId: o['draftId'], revision: o['revision'] }
    case 'keep':
    case 'retry':
    case 'completed':
      if (!hasExactly(o, ['type', 'draftId', 'revision']) || !isId(o['draftId']) || !isRevision(o['revision'])) return null
      return { type: o['type'], draftId: o['draftId'], revision: o['revision'] }
    case 'undo':
      if (!hasExactly(o, ['type', 'undoId']) || !isId(o['undoId'])) return null
      return { type: 'undo', undoId: o['undoId'] }
    case 'panel':
      if (!hasExactly(o, ['type', 'panel']) || !PANELS.includes(o['panel'] as Panel)) return null
      return { type: 'panel', panel: o['panel'] as Panel }
    case 'settings': {
      if (!hasExactly(o, ['type', 'settings'])) return null
      const s = parseSettings(o['settings'])
      return s ? { type: 'settings', settings: s } : null
    }
    case 'startCapture':
    case 'stopCapture':
    case 'refreshStats':
    case 'clearHistory':
      if (!hasExactly(o, ['type'])) return null
      return { type: o['type'] }
    default:
      return null
  }
}

const STAT_KEYS: readonly (keyof Stats)[] = [
  'analyzed', 'applied', 'copied', 'kept', 'undone', 'independent', 'retries', 'completed',
  'measuredCoachTokens', 'estimatedCoachTokens', 'level',
]

export function isValidStats(v: unknown): v is Stats {
  if (!isObj(v) || !hasExactly(v, STAT_KEYS) || !STAT_KEYS.every((k) => isUint(v[k]))) return false
  const level = v['level'] as number
  return level >= 1 && level <= 5
}

/** 분석 응답이 규격의 불변식을 지키고, 보낸 요청과 같은 ID 를 돌려줬는지 확인한다. */
export function isValidAnalysis(a: unknown, req: AnalyzeRequest): a is Analysis {
  if (!isObj(a)) return false
  const keys = ['requestId', 'draftId', 'revision', 'status', 'question', 'choices', 'suggestionId', 'rewrite', 'tip', 'skill', 'usage']
  if (!hasExactly(a, keys)) return false
  if (a['requestId'] !== req.requestId || a['draftId'] !== req.draftId || a['revision'] !== req.revision) return false
  if (typeof a['tip'] !== 'string' || !SKILLS.includes(a['skill'] as Skill)) return false
  const choices = a['choices']
  if (!Array.isArray(choices)) return false
  for (const c of choices) {
    if (!isObj(c) || !hasExactly(c, ['id', 'label']) || !isId(c['id']) || typeof c['label'] !== 'string' || c['label'] === '') return false
  }
  const u = a['usage']
  if (!isObj(u) || !hasExactly(u, ['engine', 'model', 'inputTokens', 'outputTokens', 'basis', 'latencyMs'])) return false
  if (!['local', 'remote', 'mock'].includes(u['engine'] as string) || typeof u['model'] !== 'string') return false
  if (!['measured', 'estimated', 'none'].includes(u['basis'] as string) || !isUint(u['latencyMs'])) return false
  if (u['basis'] === 'none') {
    if (u['inputTokens'] !== null || u['outputTokens'] !== null) return false
  } else if (!isUint(u['inputTokens']) || !isUint(u['outputTokens'])) return false

  const status = a['status']
  const nonEmpty = (v: unknown) => typeof v === 'string' && v.trim() !== ''
  const ids = new Set(choices.map((c) => (c as Obj)['id']))
  if (status === 'clarify') {
    if (!nonEmpty(a['question']) || choices.length < 2 || choices.length > 4 || ids.size !== choices.length) return false
  } else if (a['question'] !== null || choices.length !== 0) return false
  if (status === 'suggest') {
    if (!nonEmpty(a['suggestionId']) || !nonEmpty(a['rewrite'])) return false
  } else if (a['suggestionId'] !== null || a['rewrite'] !== null) return false
  if (!['pass', 'clarify', 'suggest', 'tip'].includes(status as string)) return false
  if (status !== 'pass' && !nonEmpty(a['tip'])) return false
  return true
}

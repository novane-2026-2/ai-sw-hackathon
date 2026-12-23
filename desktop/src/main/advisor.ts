import type { Draft, Receipt, Snapshot } from '../contract'
import { fail } from './validate'

export type AdvisorTarget = 'ollama' | 'google' | 'openai'
export function parseAdvisor(label: unknown): AdvisorTarget | null {
  return label === 'ollama' || label === 'google' || label === 'openai' ? label : null
}

type Confirmation = Pick<Draft, 'draftId' | 'revision' | 'text'> & { target: AdvisorTarget }
/** An approval is for the visible draft and service, never for the next revision. */
export function matchesApproval(value: unknown, target: AdvisorTarget | null, snapshot: Snapshot): value is Confirmation {
  if (!value || typeof value !== 'object' || !target || Object.keys(value).length !== 4) return false
  const approved = value as Partial<Confirmation>
  const d = snapshot.draft
  return !!d && !snapshot.busy && !snapshot.settings.paused && snapshot.connection === 'online' &&
    d.source === 'accessibility' && approved.target === target &&
    approved.draftId === d.draftId && approved.revision === d.revision && approved.text === d.text
}

export async function requestAdvice(value: unknown, target: AdvisorTarget | null, session: {
  getState(): Snapshot
  adviseCurrent(id: string, revision: number, text: string): Promise<Receipt>
}): Promise<Receipt> {
  if (!matchesApproval(value, target, session.getState())) {
    return fail('STALE', '초안 또는 조언 모델이 바뀌었어요. 다시 확인해 주세요.', true)
  }
  return session.adviseCurrent(value.draftId, value.revision, value.text)
}

export const allowedHandoffLink = (url: string): boolean =>
  url === 'https://chatgpt.com/' || url === 'https://claude.ai/new'

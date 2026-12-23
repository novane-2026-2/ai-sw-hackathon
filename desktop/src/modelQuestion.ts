// "이 작업엔 어떤 모델이 좋아?" 버튼이 보내는 질문. 화면과 테스트가 함께 쓴다.
export const MODEL_QUESTION = '이 작업엔 어떤 모델이 좋아?'
const MAX_DRAFT = 15_000 // 질문까지 합쳐 규격의 16,000자를 넘지 않게

export function modelQuestion(draft: string): string {
  return `${[...draft].slice(0, MAX_DRAFT).join('')}\n\n${MODEL_QUESTION}`
}

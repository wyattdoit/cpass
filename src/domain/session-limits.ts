import { canonicalJson } from './canonical.ts'
import { StudyEventSchema } from './events.ts'
import { MAX_EVENT_UTF8_BYTES, MAX_SESSION_QUESTIONS, MAX_SUBJECTIVE_ANSWER_CODE_POINTS } from './primitives.ts'

export type SessionEventKind = 'checkpointed' | 'finalized'
export interface SessionLimitRequest {
  questionCount: number
  answerCodePoints: number
  answerCodePoint?: string
  kind?: SessionEventKind
}
export interface SessionLimitResult {
  ok: boolean
  code?: string
  message?: string
  byteLength?: number
}

const sessionUuid = '00000000-0000-4000-8000-000000000000'
const utf8ByteLength = (value: string) => new TextEncoder().encode(value).length
const repeatCodePoints = (codePoint: string, count: number) => Array.from({ length: count }, () => codePoint).join('')

export function buildSyntheticSessionEvent(request: SessionLimitRequest): string {
  const answer = repeatCodePoints(request.answerCodePoint ?? '题', request.answerCodePoints)
  const questions = Array.from({ length: request.questionCount }, (_, index) => {
    const suffix = String(index + 1).padStart(12, '0')
    return {
      question_id: `00000000-0000-4000-8000-${suffix}`,
      version: 1,
      content_hash: '0'.repeat(64),
      duration_ms: 0,
      ...(request.kind === 'finalized'
        ? { answer: { status: 'answered', attempt_id: `20000000-0000-4000-8000-${suffix}`, answer: { text: answer } } }
        : { draft: answer.length === 0 ? { text: '' } : { text: answer } }),
    }
  })
  const event = {
    user_id: sessionUuid,
    event_id: sessionUuid,
    event_hash: '0'.repeat(64),
    event_type: request.kind === 'checkpointed' ? 'session.checkpointed' : 'session.finalized',
    aggregate_id: sessionUuid,
    payload: {
      bank_release: '0'.repeat(64),
      subject_id: 'accounting',
      mode: 'practice',
      exam_id: null,
      config_version: null,
      questions,
      position: 0,
      ...(request.kind === 'checkpointed'
        ? { checkpoint_client_at: '2026-12-01T00:00:00.000Z', remaining_ms: 3_600_000 }
        : { final_reason: 'manual', final_at: '2026-12-01T00:00:00.000Z' }),
    },
    schema_version: 1,
    device_id: sessionUuid,
    client_at: '2026-12-01T00:00:00.000Z',
  }
  StudyEventSchema.parse(event)
  return canonicalJson(event)
}

export function validateSyntheticSessionLimit(request: SessionLimitRequest): SessionLimitResult {
  if (!Number.isSafeInteger(request.questionCount) || request.questionCount < 1) return { ok: false, code: 'invalid_question_count', message: '题量必须为正整数' }
  if (request.questionCount > MAX_SESSION_QUESTIONS) return { ok: false, code: 'too_many_questions', message: `单场会话最多 ${MAX_SESSION_QUESTIONS} 题，当前为 ${request.questionCount} 题` }
  if (!Number.isSafeInteger(request.answerCodePoints) || request.answerCodePoints < 0) return { ok: false, code: 'invalid_answer_length', message: '答案长度必须为非负整数' }
  if (request.answerCodePoints > MAX_SUBJECTIVE_ANSWER_CODE_POINTS) return { ok: false, code: 'answer_too_long', message: `主观题单题答案最多 ${MAX_SUBJECTIVE_ANSWER_CODE_POINTS} 个 Unicode 字符，当前为 ${request.answerCodePoints}` }
  const serialized = buildSyntheticSessionEvent(request)
  const byteLength = utf8ByteLength(serialized)
  if (byteLength > MAX_EVENT_UTF8_BYTES) return { ok: false, code: 'event_too_large', message: `完整序列化事件超过 ${MAX_EVENT_UTF8_BYTES} 字节：${byteLength} 字节`, byteLength }
  return { ok: true, byteLength }
}

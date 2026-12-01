import type { AttemptAnswer, SessionFinalizedEvent } from './events'

export const IDLE_LIMIT_MS = 120_000

function epoch(value: string): number {
  const result = Date.parse(value)
  if (Number.isNaN(result)) throw new TypeError('Invalid timestamp')
  return result
}

export function examDeadline(checkpointClientAt: string, remainingMs: number): string {
  return new Date(epoch(checkpointClientAt) + Math.max(0, remainingMs)).toISOString()
}

export function recoverRemainingMs(checkpointClientAt: string, remainingMs: number, now: string): number {
  return Math.max(0, epoch(examDeadline(checkpointClientAt, remainingMs)) - epoch(now))
}

export interface ForegroundClock {
  accumulated_ms: number
  last_at: number
  idle_ms: number
  hidden: boolean
}

export interface ClockSample {
  now: number
  hidden: boolean
  active: boolean
}

export function advanceExamClock(previous: ForegroundClock, sample: ClockSample): ForegroundClock {
  const elapsed = Math.max(0, sample.now - previous.last_at)
  const activeElapsed = !previous.hidden ? Math.min(elapsed, Math.max(0, IDLE_LIMIT_MS - previous.idle_ms)) : 0
  return {
    accumulated_ms: previous.accumulated_ms + activeElapsed,
    last_at: sample.now,
    idle_ms: sample.active ? 0 : previous.idle_ms + elapsed,
    hidden: sample.hidden,
  }
}

export interface TimeoutQuestion {
  question_id: string
  version: number
  content_hash: string
  duration_ms: number
  attempt_id: string | null
  answer?: AttemptAnswer | null
}

export function createTimeoutFinalization(input: {
  bank_release: string
  subject_id: SessionFinalizedEvent['payload']['subject_id']
  mode: 'exam'
  exam_id: string
  config_version: number
  position: number
  final_at: string
  questions: readonly TimeoutQuestion[]
}): SessionFinalizedEvent['payload'] {
  return {
    bank_release: input.bank_release,
    subject_id: input.subject_id,
    mode: input.mode,
    exam_id: input.exam_id,
    config_version: input.config_version,
    position: input.position,
    final_reason: 'timeout',
    final_at: input.final_at,
    questions: input.questions.map((question) => {
      const emptyAnswer = question.answer == null
        || ('selected_options' in question.answer && question.answer.selected_options.length === 0)
        || ('text' in question.answer && question.answer.text.trim().length === 0)
      const answered = question.attempt_id !== null && !emptyAnswer
      return {
        question_id: question.question_id,
        version: question.version,
        content_hash: question.content_hash,
        duration_ms: question.duration_ms,
        answer: answered ? { status: 'answered', attempt_id: question.attempt_id as string, answer: question.answer as AttemptAnswer } : { status: 'unanswered' },
      }
    }),
  }
}

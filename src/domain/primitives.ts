import { z } from 'zod'

export const SUBJECT_IDS = ['accounting', 'auditing', 'taxation', 'economic_law', 'financial_management', 'strategy'] as const
export const QUESTION_TYPES = ['single_choice', 'multiple_choice', 'subjective'] as const
export const SubjectIdSchema = z.enum(SUBJECT_IDS)
export const QuestionTypeSchema = z.enum(QUESTION_TYPES)
export const UuidSchema = z.uuid()
export const ContentHashSchema = z.string().regex(/^[0-9a-f]{64}$/, '必须是 64 位小写十六进制 SHA-256')
export const MAX_SUBJECTIVE_ANSWER_CODE_POINTS = 5000
export const MAX_SESSION_QUESTIONS = 100
export const MAX_EVENT_UTF8_BYTES = 4 * 1024 * 1024

export function safeSum(values: Iterable<number>): number {
  let total = 0
  for (const value of values) {
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(total + value)) throw new RangeError('Safe integer aggregate overflow')
    total += value
  }
  return total
}

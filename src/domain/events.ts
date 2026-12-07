import { z } from 'zod'

import {
  ContentHashSchema,
  MAX_EVENT_UTF8_BYTES,
  MAX_SESSION_QUESTIONS,
  MAX_SUBJECTIVE_ANSWER_CODE_POINTS,
  QuestionTypeSchema,
  SubjectIdSchema,
  UuidSchema,
} from './primitives.ts'
import { canonicalJson, eventHash, hashableEvent } from './canonical.ts'

function countUnicodeCodePoints(value: string): number {
  return Array.from(value).length
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export const READABLE_SCHEMA_VERSIONS = [1, 2] as const
export const SchemaVersionSchema = z.union([z.literal(1), z.literal(2)])
export const UtcMillisecondSchema = z.iso.datetime({ offset: false, precision: 3 }).refine((value) => value.endsWith('Z'), {
  message: 'client_at must be a UTC timestamp with exactly milliseconds',
})

export const SupabaseTimestampSchema = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/.test(value)) return false
  const normalized = value.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d{2})(\d{2})?$/, (_, hours: string, minutes: string | undefined) => `${hours}:${minutes ?? '00'}`)
  return !Number.isNaN(Date.parse(normalized))
}, { message: 'server_at must be a valid timestamptz representation' })

const answerText = z.string().trim().min(1).refine((value) => countUnicodeCodePoints(value) <= MAX_SUBJECTIVE_ANSWER_CODE_POINTS, {
  message: `subjective answer must contain at most ${MAX_SUBJECTIVE_ANSWER_CODE_POINTS} Unicode code points`,
})

export const AttemptAnswerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('single'), selected_option: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('multiple'), selected_options: z.array(z.string().min(1)).min(1) }).strict(),
  z.object({ kind: z.literal('subjective'), text: answerText }).strict(),
])

// The wire format deliberately stays terse; `kind` is optional at the type boundary
// only in legacy code. New code should use these three explicit answer variants.
export const AnswerSchema = z.union([
  z.object({ selected_option: z.string().min(1) }).strict(),
  z.object({ selected_options: z.array(z.string().min(1)).refine((items) => new Set(items).size === items.length, 'selected option ids must be unique') }).strict(),
  z.object({ text: answerText }).strict(),
])
export type AttemptAnswer = z.infer<typeof AnswerSchema>

const questionSnapshot = {
  question_version: z.number().refine(Number.isSafeInteger).positive(),
  content_hash: ContentHashSchema,
  subject_id: SubjectIdSchema,
  chapter_id: UuidSchema,
  question_type: QuestionTypeSchema,
  max_score: z.number().refine(Number.isSafeInteger).positive(),
}

export const AttemptSubmittedPayloadSchema = z.object({
  attempt_id: UuidSchema,
  ...questionSnapshot,
  session_id: UuidSchema.nullable(),
  mode: z.enum(['practice', 'exam']),
  answer: AnswerSchema,
  correct: z.boolean().nullable(),
  score: z.number().refine(Number.isSafeInteger).nonnegative(),
  duration_ms: z.number().refine(Number.isSafeInteger).nonnegative(),
}).strict().superRefine((payload, context) => {
  const matches = payload.question_type === 'single_choice'
    ? 'selected_option' in payload.answer
    : payload.question_type === 'multiple_choice'
      ? 'selected_options' in payload.answer
      : 'text' in payload.answer
  if (!matches) context.addIssue({ code: 'custom', message: 'answer variant must match question_type' })
  if (payload.question_type === 'subjective') {
    if (payload.correct !== null || payload.score !== 0) context.addIssue({ code: 'custom', message: 'subjective attempts are not auto-graded' })
  } else if (payload.correct === null || payload.score !== (payload.correct ? payload.max_score : 0)) {
    context.addIssue({ code: 'custom', message: 'objective result and score must agree' })
  }
  if (payload.mode === 'exam' && payload.session_id === null) context.addIssue({ code: 'custom', message: 'exam attempts require session_id' })
  if ('selected_options' in payload.answer && payload.answer.selected_options.length === 0) context.addIssue({ code: 'custom', message: 'empty multiple-choice selections are unanswered and cannot create attempts' })
})

export const RubricResultSchema = z.object({ rubric_id: z.string().min(1), score: z.number().refine(Number.isSafeInteger).nonnegative() }).strict()
export const AttemptSelfGradedPayloadSchema = z.object({
  attempt_id: UuidSchema,
  self_score: z.number().refine(Number.isSafeInteger).nonnegative(),
  max_score: z.number().refine(Number.isSafeInteger).positive(),
  rubric_results: z.array(RubricResultSchema).max(100),
}).strict().superRefine((payload, context) => {
  if (payload.self_score > payload.max_score) context.addIssue({ code: 'custom', message: 'self_score cannot exceed max_score' })
  const ids = payload.rubric_results.map((item) => item.rubric_id)
  if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', message: 'rubric results must be unique' })
  if (payload.rubric_results.some((item) => item.score > payload.max_score)) context.addIssue({ code: 'custom', message: 'rubric score exceeds max_score' })
  if (payload.rubric_results.reduce((sum, item) => sum + item.score, 0) > payload.max_score) context.addIssue({ code: 'custom', message: 'rubric total cannot exceed max_score' })
})

const sessionQuestion = {
  question_id: UuidSchema,
  version: z.number().refine(Number.isSafeInteger).positive(),
  content_hash: ContentHashSchema,
  duration_ms: z.number().refine(Number.isSafeInteger).nonnegative(),
}

export const CheckpointQuestionSchema = z.object({
  ...sessionQuestion,
  draft: z.union([AnswerSchema, z.object({ text: z.string().max(0) }).strict()]).nullable(),
}).strict()

const sessionBase = {
  bank_release: ContentHashSchema,
  subject_id: SubjectIdSchema,
  position: z.number().refine(Number.isSafeInteger).nonnegative(),
  mode: z.enum(['practice', 'exam']),
  exam_id: UuidSchema.nullable(),
  config_version: z.number().refine(Number.isSafeInteger).positive().nullable(),
}

function validateSessionMode(payload: { mode: 'practice' | 'exam'; exam_id: string | null; config_version: number | null }, context: z.RefinementCtx): void {
  const valid = payload.mode === 'exam' ? payload.exam_id !== null && payload.config_version !== null : payload.exam_id === null && payload.config_version === null
  if (!valid) context.addIssue({ code: 'custom', message: 'practice sessions require null exam metadata; exam sessions require exam_id and config_version' })
}

function validateUniqueQuestions(questions: readonly { question_id: string }[], context: z.RefinementCtx): void {
  const ids = questions.map((question) => question.question_id)
  if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', message: 'session question ids must be unique' })
}

export const SessionCheckpointedPayloadSchema = z.object({
  ...sessionBase,
  questions: z.array(CheckpointQuestionSchema).min(1).max(MAX_SESSION_QUESTIONS),
  checkpoint_client_at: UtcMillisecondSchema,
  remaining_ms: z.number().refine(Number.isSafeInteger).nonnegative(),
}).strict().superRefine((payload, context) => {
  if (payload.position >= payload.questions.length) context.addIssue({ code: 'custom', message: 'position must reference a session question' })
  validateSessionMode(payload, context)
  validateUniqueQuestions(payload.questions, context)
})

export const FinalAnswerSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('answered'), attempt_id: UuidSchema, answer: AnswerSchema }).strict(),
  z.object({ status: z.literal('unanswered') }).strict(),
])
export const FinalizedQuestionSchema = z.object({ ...sessionQuestion, answer: FinalAnswerSchema }).strict()
export const SessionFinalizedPayloadSchema = z.object({
  ...sessionBase,
  questions: z.array(FinalizedQuestionSchema).min(1).max(MAX_SESSION_QUESTIONS),
  final_reason: z.enum(['manual', 'timeout']),
  final_at: UtcMillisecondSchema,
}).strict().superRefine((payload, context) => {
  if (payload.position >= payload.questions.length) context.addIssue({ code: 'custom', message: 'position must reference a session question' })
  validateSessionMode(payload, context)
  const ids = payload.questions.map((question) => question.question_id)
  if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', message: 'session question ids must be unique' })
  const attempts = payload.questions.flatMap((question) => question.answer.status === 'answered' ? [question.answer.attempt_id] : [])
  if (new Set(attempts).size !== attempts.length) context.addIssue({ code: 'custom', message: 'finalized attempt ids must be unique' })
  if (payload.questions.some((question) => question.answer.status === 'answered' && 'selected_options' in question.answer.answer && question.answer.answer.selected_options.length === 0)) context.addIssue({ code: 'custom', message: 'empty selections must use unanswered' })
})

export const FavoriteChangedPayloadSchema = z.object({
  favorite: z.boolean(),
  question_version: z.number().refine(Number.isSafeInteger).positive(),
  content_hash: ContentHashSchema,
}).strict()

const caseOptionId = z.string().min(1).max(32).regex(/^[a-z0-9_]+$/)
const caseFactChoices = z.array(caseOptionId).min(1).max(6)
  .refine((ids) => new Set(ids).size === ids.length, 'case option ids must be unique')

export const CaseProgressSavedPayloadSchema = z.object({
  case_version: z.number().int().positive(),
  run_id: UuidSchema,
  exercise: z.enum(['guided', 'transfer', 'revisit']),
  answers: z.union([z.tuple([caseFactChoices]), z.tuple([caseFactChoices, z.tuple([caseOptionId])])]),
}).strict()

export const ExamScheduleSchema = z.object({ exam_id: UuidSchema, scheduled_date: z.iso.date() }).strict()
export const PlanChangedPayloadSchema = z.object({
  plan_id: UuidSchema,
  exam_date: z.iso.date(),
  subject_ids: z.array(SubjectIdSchema).min(1),
  daily_new_questions: z.number().refine(Number.isSafeInteger).nonnegative(),
  daily_review_questions: z.number().refine(Number.isSafeInteger).nonnegative(),
  plan_version: z.number().refine(Number.isSafeInteger).positive(),
  exam_schedule: z.array(ExamScheduleSchema),
}).strict()

export const PracticePreferencesPayloadSchema = z.object({
  default_subject_id: SubjectIdSchema,
  default_question_count: z.union([z.literal(20), z.literal(50), z.literal(100), z.literal(200)]),
}).strict()

const envelope = {
  user_id: UuidSchema,
  event_id: UuidSchema,
  event_hash: ContentHashSchema,
  aggregate_id: z.string().min(1),
  schema_version: SchemaVersionSchema,
  device_id: UuidSchema,
  client_at: UtcMillisecondSchema,
  server_at: SupabaseTimestampSchema.optional(),
}

export const AttemptSubmittedSchema = z.object({ ...envelope, event_type: z.literal('attempt.submitted'), aggregate_id: UuidSchema, payload: AttemptSubmittedPayloadSchema }).strict().superRefine((event, context) => {
  if (event.payload.attempt_id !== event.event_id) context.addIssue({ code: 'custom', message: 'attempt.submitted attempt_id must equal event_id' })
})
export const AttemptSelfGradedSchema = z.object({ ...envelope, event_type: z.literal('attempt.self_graded'), aggregate_id: UuidSchema, payload: AttemptSelfGradedPayloadSchema }).strict()
export const SessionCheckpointedSchema = z.object({ ...envelope, event_type: z.literal('session.checkpointed'), aggregate_id: UuidSchema, payload: SessionCheckpointedPayloadSchema }).strict()
export const SessionFinalizedSchema = z.object({ ...envelope, event_type: z.literal('session.finalized'), aggregate_id: UuidSchema, payload: SessionFinalizedPayloadSchema }).strict()
export const FavoriteChangedSchema = z.object({ ...envelope, event_type: z.literal('favorite.changed'), aggregate_id: UuidSchema, payload: FavoriteChangedPayloadSchema }).strict()
export const CaseProgressSavedSchema = z.object({
  ...envelope,
  event_type: z.literal('case.progress_saved'),
  aggregate_id: UuidSchema,
  schema_version: z.literal(1),
  payload: CaseProgressSavedPayloadSchema,
}).strict()
export const PlanChangedSchema = z.object({ ...envelope, event_type: z.literal('plan.changed'), aggregate_id: UuidSchema, payload: PlanChangedPayloadSchema }).strict().superRefine((event, context) => {
  if (event.payload.plan_id !== event.aggregate_id) context.addIssue({ code: 'custom', message: 'plan_id must equal aggregate_id' })
})
export const PracticePreferencesChangedSchema = z.object({
  ...envelope,
  event_type: z.literal('practice_preferences.changed'),
  aggregate_id: UuidSchema,
  schema_version: z.literal(1),
  payload: PracticePreferencesPayloadSchema,
}).strict().superRefine((event, context) => {
  if (event.aggregate_id !== event.user_id) context.addIssue({ code: 'custom', message: 'practice preferences aggregate_id must equal user_id' })
})

const EventUnionSchema = z.discriminatedUnion('event_type', [
  AttemptSubmittedSchema,
  AttemptSelfGradedSchema,
  SessionCheckpointedSchema,
  SessionFinalizedSchema,
  FavoriteChangedSchema,
  CaseProgressSavedSchema,
  PlanChangedSchema,
  PracticePreferencesChangedSchema,
])

export const StudyEventSchema = EventUnionSchema.superRefine((event, context) => {
  try {
    if (utf8ByteLength(canonicalJson(hashableEvent(event))) > MAX_EVENT_UTF8_BYTES) {
      context.addIssue({ code: 'custom', message: 'canonical serialized event exceeds 4 MiB' })
    }
  } catch {
    // Invalid envelope fields (e.g. malformed client_at) are reported by the
    // field schemas themselves; the size check only applies to valid events.
  }
})

export type RubricResult = z.infer<typeof RubricResultSchema>
export type AttemptSubmittedEvent = z.infer<typeof AttemptSubmittedSchema>
export type AttemptSelfGradedEvent = z.infer<typeof AttemptSelfGradedSchema>
export type SessionCheckpointedEvent = z.infer<typeof SessionCheckpointedSchema>
export type SessionFinalizedEvent = z.infer<typeof SessionFinalizedSchema>
export type FavoriteChangedEvent = z.infer<typeof FavoriteChangedSchema>
export type CaseProgressSavedEvent = z.infer<typeof CaseProgressSavedSchema>
export type CaseProgressSavedPayload = z.infer<typeof CaseProgressSavedPayloadSchema>
export type PlanChangedEvent = z.infer<typeof PlanChangedSchema>
export type PracticePreferencesChangedEvent = z.infer<typeof PracticePreferencesChangedSchema>
export type PracticePreferences = z.infer<typeof PracticePreferencesPayloadSchema>
export type StudyEvent = z.infer<typeof EventUnionSchema>
export type NewStudyEvent = StudyEvent extends infer T ? T extends StudyEvent ? Omit<T, 'event_hash' | 'server_at'> : never : never
export type Plan = z.infer<typeof PlanChangedPayloadSchema>
export type FinalizedQuestion = z.infer<typeof FinalizedQuestionSchema>

export function parseStudyEvent(input: unknown): StudyEvent {
  return StudyEventSchema.parse(input)
}

export async function createEvent(input: NewStudyEvent): Promise<StudyEvent> {
  const normalized = StudyEventSchema.parse({ ...input, event_hash: '0'.repeat(64) })
  return StudyEventSchema.parse({ ...normalized, event_hash: await eventHash(normalized) })
}

export const createAttemptSubmitted = (input: Omit<AttemptSubmittedEvent, 'event_hash' | 'server_at'>) => createEvent(input)
export const createAttemptSelfGraded = (input: Omit<AttemptSelfGradedEvent, 'event_hash' | 'server_at'>) => createEvent(input)
export const createSessionCheckpointed = (input: Omit<SessionCheckpointedEvent, 'event_hash' | 'server_at'>) => createEvent(input)
export const createSessionFinalized = (input: Omit<SessionFinalizedEvent, 'event_hash' | 'server_at'>) => createEvent(input)
export const createFavoriteChanged = (input: Omit<FavoriteChangedEvent, 'event_hash' | 'server_at'>) => createEvent(input)
export const createPlanChanged = (input: Omit<PlanChangedEvent, 'event_hash' | 'server_at'>) => createEvent(input)
export const createPracticePreferencesChanged = (input: Omit<PracticePreferencesChangedEvent, 'event_hash' | 'server_at'>) => createEvent(input)

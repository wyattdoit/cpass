import { canonicalJson, compareCodeUnits, hashableEvent, verifyEventHash } from './canonical'
import {
  StudyEventSchema,
} from './events'
import type {
  AttemptSelfGradedEvent,
  AttemptSubmittedEvent,
  PlanChangedEvent,
  SessionFinalizedEvent,
  SessionCheckpointedEvent,
  StudyEvent,
} from './events'

export function compareBusinessOrder(left: Pick<StudyEvent, 'client_at' | 'event_id'>, right: Pick<StudyEvent, 'client_at' | 'event_id'>): number {
  return compareCodeUnits(left.client_at, right.client_at) || compareCodeUnits(left.event_id, right.event_id)
}

export interface QuestionProjection {
  latest_attempt_id: string
  status: 'correct' | 'incorrect' | 'pending_self_grading' | 'self_graded'
  mastery: 'mastered' | 'unmastered'
  self_score: number | null
  max_score: number
}

export interface SessionQuestionProjection {
  question_id: string
  status: 'answered' | 'unanswered' | 'incomplete'
  attempt_id: string | null
}

export interface SessionProjection {
  session_id: string
  status: 'active' | 'finalized'
  final_event_id: string | null
  questions: SessionQuestionProjection[]
  incomplete: boolean
  conflicts: string[]
  checkpoint: SessionCheckpointedEvent['payload'] | null
  final: SessionFinalizedEvent['payload'] | null
}

export interface Projection {
  validEvents: StudyEvent[]
  invalidEventIds: string[]
  conflictingEventIds: string[]
  effectiveAttempts: AttemptSubmittedEvent[]
  questions: Record<string, QuestionProjection>
  sessions: Record<string, SessionProjection>
  favorites: Record<string, boolean>
  plans: Record<string, PlanChangedEvent['payload']>
  latestSelfGrades: Record<string, AttemptSelfGradedEvent>
}

function latest<T extends StudyEvent>(events: readonly T[]): T | undefined {
  return [...events].sort(compareBusinessOrder).at(-1)
}

export async function projectEvents(input: readonly unknown[]): Promise<Projection> {
  const verified: StudyEvent[] = []
  const invalidEventIds: string[] = []
  for (const [index, value] of input.entries()) {
    const result = StudyEventSchema.safeParse(value)
    if (!result.success) {
      invalidEventIds.push(`invalid-index-${index}`)
      continue
    }
    if (!await verifyEventHash(result.data)) invalidEventIds.push(result.data.event_id)
    else verified.push(result.data)
  }
  return buildProjection(verified, invalidEventIds)
}

/** Synchronous projection for events already schema- and hash-verified at ingest. */
export function projectVerifiedEvents(input: readonly unknown[]): Projection {
  const verified: StudyEvent[] = []
  const invalidEventIds: string[] = []
  for (const [index, value] of input.entries()) {
    const result = StudyEventSchema.safeParse(value)
    if (result.success) verified.push(result.data)
    else invalidEventIds.push(`invalid-index-${index}`)
  }
  return buildProjection(verified, invalidEventIds)
}

function buildProjection(events: readonly StudyEvent[], invalidEventIds: string[]): Projection {
  const byId = new Map<string, { event: StudyEvent; canonical: string }>()
  const conflicting = new Set<string>()
  for (const event of events) {
    const canonical = canonicalJson(hashableEvent(event))
    const previous = byId.get(event.event_id)
    if (previous && previous.canonical !== canonical) conflicting.add(event.event_id)
    else if (!previous || canonicalJson(event) < canonicalJson(previous.event)) byId.set(event.event_id, { event, canonical })
  }
  const conflictingEventIds = [...conflicting].sort(compareCodeUnits)
  const validEvents = [...byId.values()].filter((item) => !conflicting.has(item.event.event_id)).map((item) => item.event).sort(compareBusinessOrder)
  const attempts = validEvents.filter((event): event is AttemptSubmittedEvent => event.event_type === 'attempt.submitted')
  const finals = validEvents.filter((event): event is SessionFinalizedEvent => event.event_type === 'session.finalized')
  const grades = validEvents.filter((event): event is AttemptSelfGradedEvent => event.event_type === 'attempt.self_graded')
  const attemptById = new Map(attempts.map((event) => [event.event_id, event]))
  const finalBySession = new Map<string, SessionFinalizedEvent[]>()
  for (const event of finals) {
    const group = finalBySession.get(event.aggregate_id) ?? []
    group.push(event)
    finalBySession.set(event.aggregate_id, group)
  }
  const selectedFinals = new Map<string, SessionFinalizedEvent>()
  for (const [sessionId, events] of finalBySession) selectedFinals.set(sessionId, [...events].sort(compareBusinessOrder)[0] as SessionFinalizedEvent)
  function matchesFinal(attempt: AttemptSubmittedEvent, final: SessionFinalizedEvent, question: SessionFinalizedEvent['payload']['questions'][number]): boolean {
    return attempt.payload.mode === 'exam'
      && attempt.payload.session_id === final.aggregate_id
      && attempt.aggregate_id === question.question_id
      && attempt.payload.question_version === question.version
      && attempt.payload.content_hash === question.content_hash
      && attempt.payload.duration_ms === question.duration_ms
      && canonicalJson(attempt.payload.answer) === canonicalJson(question.answer.status === 'answered' ? question.answer.answer : null)
  }
  function isEffectiveExamAttempt(attempt: AttemptSubmittedEvent): boolean {
    const final = attempt.payload.session_id === null ? undefined : selectedFinals.get(attempt.payload.session_id)
    return final !== undefined && final.payload.questions.some((question) => question.answer.status === 'answered' && question.answer.attempt_id === attempt.event_id && matchesFinal(attempt, final, question))
  }
  const effectiveAttempts = attempts.filter((attempt) => attempt.payload.mode === 'practice' || isEffectiveExamAttempt(attempt))
  const effectiveIds = new Set(effectiveAttempts.map((attempt) => attempt.event_id))
  const latestSelfGrades: Record<string, AttemptSelfGradedEvent> = {}
  for (const grade of grades) {
    const attempt = attemptById.get(grade.payload.attempt_id)
    if (!effectiveIds.has(grade.payload.attempt_id) || attempt?.aggregate_id !== grade.aggregate_id || attempt.payload.max_score !== grade.payload.max_score) continue
    const previous = latestSelfGrades[grade.payload.attempt_id]
    if (!previous || compareBusinessOrder(grade, previous) > 0) latestSelfGrades[grade.payload.attempt_id] = grade
  }

  const questions: Record<string, QuestionProjection> = {}
  const attemptsByQuestion = new Map<string, AttemptSubmittedEvent[]>()
  for (const attempt of effectiveAttempts) {
    const group = attemptsByQuestion.get(attempt.aggregate_id) ?? []
    group.push(attempt)
    attemptsByQuestion.set(attempt.aggregate_id, group)
  }
  for (const [questionId, history] of attemptsByQuestion) {
    const current = latest(history) as AttemptSubmittedEvent
    const grade = latestSelfGrades[current.event_id]
    if (current.payload.question_type === 'subjective') {
      questions[questionId] = {
        latest_attempt_id: current.event_id,
        status: grade ? 'self_graded' : 'pending_self_grading',
        mastery: grade?.payload.self_score === current.payload.max_score ? 'mastered' : 'unmastered',
        self_score: grade?.payload.self_score ?? null,
        max_score: current.payload.max_score,
      }
    } else {
      questions[questionId] = {
        latest_attempt_id: current.event_id,
        status: current.payload.correct ? 'correct' : 'incorrect',
        mastery: current.payload.correct ? 'mastered' : 'unmastered',
        self_score: null,
        max_score: current.payload.max_score,
      }
    }
  }

  const sessions: Record<string, SessionProjection> = {}
  const latestCheckpoints = new Map<string, SessionCheckpointedEvent>()
  for (const event of validEvents) {
    if (event.event_type !== 'session.checkpointed') continue
    const previous = latestCheckpoints.get(event.aggregate_id)
    if (!previous || compareBusinessOrder(event, previous) > 0) latestCheckpoints.set(event.aggregate_id, event)
  }
  const sessionIds = new Set(validEvents.filter((event) => event.event_type.startsWith('session.')).map((event) => event.aggregate_id))
  for (const sessionId of sessionIds) {
    const checkpoint = latestCheckpoints.get(sessionId)
    const final = selectedFinals.get(sessionId)
    if (final) {
      const all = finalBySession.get(sessionId) ?? []
      const projectedQuestions = final.payload.questions.map((question) => {
        if (question.answer.status === 'unanswered') return { question_id: question.question_id, status: 'unanswered' as const, attempt_id: null }
        const attempt = attemptById.get(question.answer.attempt_id)
        const linked = attempt !== undefined && matchesFinal(attempt, final, question)
        return { question_id: question.question_id, status: linked ? 'answered' as const : 'incomplete' as const, attempt_id: question.answer.attempt_id }
      })
      sessions[sessionId] = {
        session_id: sessionId,
        status: 'finalized',
        final_event_id: final.event_id,
        questions: projectedQuestions,
        incomplete: projectedQuestions.some((question) => question.status === 'incomplete'),
        conflicts: all.filter((event) => event.event_id !== final.event_id).map((event) => event.event_id),
        checkpoint: checkpoint?.payload ?? null,
        final: final.payload,
      }
    } else {
      sessions[sessionId] = { session_id: sessionId, status: 'active', final_event_id: null, questions: [], incomplete: false, conflicts: [], checkpoint: checkpoint?.payload ?? null, final: null }
    }
  }

  const favorites: Record<string, boolean> = {}
  for (const event of validEvents.filter((item) => item.event_type === 'favorite.changed')) favorites[event.aggregate_id] = event.payload.favorite
  const plans: Record<string, PlanChangedEvent['payload']> = {}
  for (const event of validEvents.filter((item): item is PlanChangedEvent => item.event_type === 'plan.changed')) plans[event.aggregate_id] = event.payload

  return { validEvents, invalidEventIds, conflictingEventIds, effectiveAttempts, questions, sessions, favorites, plans, latestSelfGrades }
}

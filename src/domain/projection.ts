import { compareCodeUnits } from './canonical'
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

export function projectEvents(input: readonly StudyEvent[]): Projection {
  const parsed = input.map((event) => ({ event, result: StudyEventSchema.safeParse(event) }))
  const invalidEventIds = parsed.filter((item) => !item.result.success).map((item) => item.event.event_id)
  const unique = new Map<string, StudyEvent>()
  for (const item of parsed) if (item.result.success) unique.set(item.event.event_id, item.result.data)
  const validEvents = [...unique.values()].sort(compareBusinessOrder)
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
  const allowedAttemptIds = new Set<string>()
  for (const [sessionId, final] of selectedFinals) {
    for (const question of final.payload.questions) if (question.answer.status === 'answered') allowedAttemptIds.add(`${sessionId}:${question.answer.attempt_id}`)
  }
  const effectiveAttempts = attempts.filter((attempt) => attempt.payload.mode === 'practice' || (attempt.payload.session_id !== null && allowedAttemptIds.has(`${attempt.payload.session_id}:${attempt.event_id}`)))
  const effectiveIds = new Set(effectiveAttempts.map((attempt) => attempt.event_id))
  const latestSelfGrades: Record<string, AttemptSelfGradedEvent> = {}
  for (const grade of grades) {
    if (!effectiveIds.has(grade.payload.attempt_id)) continue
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
  const sessionIds = new Set(validEvents.filter((event) => event.event_type.startsWith('session.')).map((event) => event.aggregate_id))
  for (const sessionId of sessionIds) {
    const checkpoint = latest(validEvents.filter((event): event is SessionCheckpointedEvent => event.event_type === 'session.checkpointed' && event.aggregate_id === sessionId))
    const final = selectedFinals.get(sessionId)
    if (final) {
      const all = finalBySession.get(sessionId) ?? []
      const projectedQuestions = final.payload.questions.map((question) => {
        if (question.answer.status === 'unanswered') return { question_id: question.question_id, status: 'unanswered' as const, attempt_id: null }
        const attempt = attemptById.get(question.answer.attempt_id)
        const linked = attempt?.payload.session_id === sessionId && attempt.aggregate_id === question.question_id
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

  return { validEvents, invalidEventIds, effectiveAttempts, questions, sessions, favorites, plans, latestSelfGrades }
}

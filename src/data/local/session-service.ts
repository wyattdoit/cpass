import { createEvent } from '@/domain/events.ts'
import { gradeAttempt } from '@/domain/grading.ts'
import type { AttemptAnswer, AttemptSubmittedEvent, NewStudyEvent, SessionCheckpointedEvent, SessionFinalizedEvent } from '@/domain/events.ts'
import { examDeadline, recoverRemainingMs } from '@/domain/exam.ts'
import type { QuestionType, SubjectId } from '@/domain/content.ts'
import { sessionOrder } from '@/domain/session-order.ts'
import { UuidSchema } from '@/domain/primitives.ts'
import { compareBusinessOrder } from '@/domain/projection.ts'

import type { LocalEventStore } from './event-store.ts'

export const CHECKPOINT_DEBOUNCE_MS = 500

export interface SessionQuestionDefinition {
  question_id: string
  version: number
  content_hash: string
  question_type: QuestionType
  chapter_id: string
  max_score: number
  correct_answer?: string | readonly string[] | undefined
}

export interface SessionDraft {
  question_id: string
  duration_ms: number
  draft: AttemptAnswer | { text: '' } | null
}

export interface CreateSessionInput {
  session_id?: string
  mode: 'practice' | 'exam'
  bank_release: string
  subject_id: SubjectId
  exam_id?: string
  config_version?: number
  remaining_ms?: number
  questions: readonly SessionQuestionDefinition[]
  preserve_question_order?: boolean
  client_at?: string
}

export interface SaveCheckpointInput {
  session_id: string
  questions: readonly SessionDraft[]
  position: number
  client_at?: string
  remaining_ms?: number
}

export interface FinalizeSessionInput {
  session_id: string
  questions: readonly SessionQuestionDefinition[]
  drafts?: readonly SessionDraft[]
  reason: 'manual' | 'timeout'
  final_at?: string
}

export interface RecoveredSession {
  checkpoint: SessionCheckpointedEvent['payload'] | null
  remaining_ms: number
  deadline: string | null
  finalized: SessionFinalizedEvent | null
}

const sessionQueues = new Map<string, Promise<void>>()

async function withSessionLock<T>(key: string, callback: () => Promise<T>): Promise<T> {
  const previous = sessionQueues.get(key) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => { release = resolve })
  const queued = previous.then(() => current)
  sessionQueues.set(key, queued)
  await previous
  try {
    return await callback()
  } finally {
    release()
    if (sessionQueues.get(key) === queued) sessionQueues.delete(key)
  }
}

function answered(answer: AttemptAnswer | { text: '' } | null | undefined): answer is AttemptAnswer {
  if (!answer) return false
  if ('selected_options' in answer) return answer.selected_options.length > 0
  if ('text' in answer) return answer.text.trim().length > 0
  return answer.selected_option.length > 0
}

function iso(date: Date): string {
  return date.toISOString()
}

export class SessionService {
  constructor(readonly store: LocalEventStore) {}

  private get owner(): string {
    return this.store.ownerUserId
  }

  private async device(): Promise<string> {
    return (await this.store.identity()).device_id
  }

  async createSession(input: CreateSessionInput): Promise<SessionCheckpointedEvent> {
    const clientAt = input.client_at ?? iso(new Date())
    const sessionId = UuidSchema.parse(input.session_id ?? globalThis.crypto.randomUUID())
    const exam = input.mode === 'exam'
    const order = sessionOrder(input.mode, input.questions.map((question) => question.question_type))
    const questions = input.preserve_question_order ? input.questions : order.map(({ position }) => input.questions[position]!)
    const event = await createEvent({
      user_id: this.owner,
      event_id: globalThis.crypto.randomUUID(),
      event_type: 'session.checkpointed',
      aggregate_id: sessionId,
      schema_version: 1,
      device_id: await this.device(),
      client_at: clientAt,
      payload: {
        bank_release: input.bank_release,
        subject_id: input.subject_id,
        mode: input.mode,
        exam_id: exam ? UuidSchema.parse(input.exam_id) : null,
        config_version: exam ? input.config_version ?? 1 : null,
        questions: questions.map((question) => ({ question_id: question.question_id, version: question.version, content_hash: question.content_hash, duration_ms: 0, draft: null })),
        position: input.preserve_question_order ? order[0]?.position ?? 0 : 0,
        checkpoint_client_at: clientAt,
        remaining_ms: exam ? Math.max(0, input.remaining_ms ?? 0) : 0,
      },
    }) as SessionCheckpointedEvent
    await this.store.appendEvents([event])
    return event
  }

  private async current(sessionId: string): Promise<{ checkpoint: SessionCheckpointedEvent | null; final: SessionFinalizedEvent | null }> {
    const projection = await this.store.getProjection()
    const session = projection?.sessions[sessionId]
    const events = projection?.validEvents
    if (events) {
      return {
        checkpoint: events.findLast((event): event is SessionCheckpointedEvent => event.event_type === 'session.checkpointed' && event.aggregate_id === sessionId) ?? null,
        final: events.find((event): event is SessionFinalizedEvent => event.event_type === 'session.finalized' && event.event_id === session?.final_event_id) ?? null,
      }
    }
    const stored = await this.store.getAllEvents()
    return {
      checkpoint: stored.filter((event): event is SessionCheckpointedEvent => event.event_type === 'session.checkpointed' && event.aggregate_id === sessionId).sort(compareBusinessOrder).at(-1) ?? null,
      final: null,
    }
  }

  async saveCheckpoint(input: SaveCheckpointInput): Promise<SessionCheckpointedEvent | null> {
    const sessionId = UuidSchema.parse(input.session_id)
    return withSessionLock(`${this.store.db.databaseName}:${sessionId}`, async () => {
      const current = await this.current(sessionId)
      if (current.final) return null
      if (!current.checkpoint) throw new Error('Cannot checkpoint an unknown session')
      const previous = current.checkpoint.payload
      if (input.questions.length !== previous.questions.length || input.questions.some((question, index) => question.question_id !== previous.questions[index]?.question_id)) {
        throw new Error('Checkpoint must preserve the complete ordered question list')
      }
      const clientAt = input.client_at ?? iso(new Date())
      const remainingMs = previous.mode === 'exam'
        ? recoverRemainingMs(previous.checkpoint_client_at, previous.remaining_ms, clientAt)
        : 0
      const event = await createEvent({
        user_id: this.owner,
        event_id: globalThis.crypto.randomUUID(),
        event_type: 'session.checkpointed',
        aggregate_id: sessionId,
        schema_version: 1,
        device_id: await this.device(),
        client_at: clientAt,
        payload: {
          bank_release: previous.bank_release,
          subject_id: previous.subject_id,
          mode: previous.mode,
          exam_id: previous.exam_id,
          config_version: previous.config_version,
          questions: input.questions.map((question) => {
            const original = previous.questions.find((candidate) => candidate.question_id === question.question_id)
            if (!original) throw new Error('Unknown session question')
            return { question_id: question.question_id, version: original.version, content_hash: original.content_hash, duration_ms: question.duration_ms, draft: question.draft }
          }),
          position: input.position,
          checkpoint_client_at: clientAt,
          remaining_ms: input.remaining_ms ?? remainingMs,
        },
      }) as SessionCheckpointedEvent
      await this.store.appendEvents([event])
      return event
    })
  }

  async resumeSession(sessionId: string, questions: readonly SessionQuestionDefinition[], now = new Date()): Promise<RecoveredSession> {
    const current = await this.current(sessionId)
    if (current.final) return { checkpoint: current.checkpoint?.payload ?? null, remaining_ms: 0, deadline: null, finalized: current.final }
    if (!current.checkpoint) throw new Error('Session not found')
    const remaining = current.checkpoint.payload.mode === 'exam'
      ? recoverRemainingMs(current.checkpoint.payload.checkpoint_client_at, current.checkpoint.payload.remaining_ms, iso(now))
      : 0
    const deadline = current.checkpoint.payload.mode === 'exam' ? examDeadline(current.checkpoint.payload.checkpoint_client_at, current.checkpoint.payload.remaining_ms) : null
    if (current.checkpoint.payload.mode === 'exam' && remaining === 0) {
      const result = await this.finalizeSession({ session_id: sessionId, questions, reason: 'timeout', final_at: deadline ?? iso(now) })
      return { checkpoint: current.checkpoint.payload, remaining_ms: 0, deadline, finalized: result.final }
    }
    return { checkpoint: current.checkpoint.payload, remaining_ms: remaining, deadline, finalized: null }
  }

  async finalizeSession(input: FinalizeSessionInput): Promise<{ final: SessionFinalizedEvent; attempts: AttemptSubmittedEvent[]; alreadyFinalized: boolean }> {
    const sessionId = UuidSchema.parse(input.session_id)
    return withSessionLock(`${this.store.db.databaseName}:${sessionId}`, async () => {
      const current = await this.current(sessionId)
      if (current.final) {
        const ids = new Set(current.final.payload.questions.flatMap((question) => question.answer.status === 'answered' ? [question.answer.attempt_id] : []))
        const attempts = (await this.store.getAllEvents()).filter((event): event is AttemptSubmittedEvent => event.event_type === 'attempt.submitted' && ids.has(event.event_id))
        return { final: current.final, attempts, alreadyFinalized: true }
      }
      if (!current.checkpoint) throw new Error('Session not found')
      const checkpoint = current.checkpoint.payload
      const byId = new Map(input.questions.map((question) => [question.question_id, question]))
      if (byId.size !== checkpoint.questions.length) throw new Error('Finalization requires every question definition')
      const drafts = new Map((input.drafts ?? checkpoint.questions).map((draft) => [draft.question_id, draft]))
      const finalAt = input.final_at ?? iso(new Date())
      const events: NewStudyEvent[] = []
      const attemptIds = new Map<string, string>()
      for (const saved of checkpoint.questions) {
        const definition = byId.get(saved.question_id)
        if (!definition || definition.version !== saved.version || definition.content_hash !== saved.content_hash) throw new Error(`Question definition mismatch: ${saved.question_id}`)
        const draft = drafts.get(saved.question_id)
        const answer = draft ? draft.draft : saved.draft
        const attemptId = globalThis.crypto.randomUUID()
        attemptIds.set(saved.question_id, attemptId)
        if (!answered(answer)) continue
        if (definition.question_type !== 'subjective' && definition.correct_answer === undefined) throw new Error(`Objective question ${saved.question_id} needs a correct answer`)
        const grade = gradeAttempt({
          question_type: definition.question_type,
          max_score: definition.max_score,
          answer,
        }, { answer: definition.correct_answer ?? '' })
        const event: NewStudyEvent = {
          user_id: this.owner,
          event_id: attemptId,
          event_type: 'attempt.submitted',
          aggregate_id: saved.question_id,
          schema_version: 1,
          device_id: await this.device(),
          client_at: finalAt,
          payload: {
            attempt_id: attemptId,
            question_version: saved.version,
            content_hash: saved.content_hash,
            subject_id: checkpoint.subject_id,
            chapter_id: definition.chapter_id,
            question_type: definition.question_type,
            max_score: definition.max_score,
            session_id: sessionId,
            mode: checkpoint.mode,
            answer,
            correct: grade.correct,
            score: grade.score,
            duration_ms: drafts.get(saved.question_id)?.duration_ms ?? saved.duration_ms,
          },
        }
        events.push(event)
      }
      const finalId = globalThis.crypto.randomUUID()
      const final: NewStudyEvent = {
        user_id: this.owner,
        event_id: finalId,
        event_type: 'session.finalized',
        aggregate_id: sessionId,
        schema_version: 1,
        device_id: await this.device(),
        client_at: finalAt,
        payload: {
          bank_release: checkpoint.bank_release,
          subject_id: checkpoint.subject_id,
          mode: checkpoint.mode,
          exam_id: checkpoint.exam_id,
          config_version: checkpoint.config_version,
          position: checkpoint.position,
          final_reason: input.reason,
          final_at: finalAt,
          questions: checkpoint.questions.map((saved) => {
            const draft = drafts.get(saved.question_id)
            const answer = draft ? draft.draft : saved.draft
            return {
              question_id: saved.question_id,
              version: saved.version,
              content_hash: saved.content_hash,
              duration_ms: drafts.get(saved.question_id)?.duration_ms ?? saved.duration_ms,
              answer: answered(answer) ? { status: 'answered', attempt_id: attemptIds.get(saved.question_id) as string, answer } : { status: 'unanswered' },
            }
          }),
        },
      }
      events.push(final)
      const created = await Promise.all(events.map((event) => createEvent(event)))
      await this.store.appendEvents(created)
      return {
        final: created.at(-1) as SessionFinalizedEvent,
        attempts: created.slice(0, -1) as AttemptSubmittedEvent[],
        alreadyFinalized: false,
      }
    })
  }
}

import type { Question } from '@/domain/content'
import { projectEvents } from '@/domain/projection'

import { createEvent } from '@/domain/events'
import type { AttemptSubmittedEvent, NewStudyEvent, SessionCheckpointedEvent, SessionFinalizedEvent, StudyEvent } from '@/domain/events'


export const ids = {
  user: '10000000-0000-4000-8000-000000000001',
  device: '10000000-0000-4000-8000-000000000002',
  session: '10000000-0000-4000-8000-000000000003',
  question: '10000000-0000-4000-8000-000000000004',
  attempt: '10000000-0000-4000-8000-000000000005',
  plan: '10000000-0000-4000-8000-000000000006',
} as const

export const base = {
  user_id: ids.user,
  device_id: ids.device,
  schema_version: 1 as const,
  client_at: '2026-12-01T00:00:00.000Z',
  event_hash: '0'.repeat(64),
}

export function submitted(overrides: Record<string, unknown> = {}): AttemptSubmittedEvent {
  const { payload: payloadOverrides, ...eventOverrides } = overrides
  const eventId = (eventOverrides.event_id as string | undefined) ?? ids.attempt
  return {
    ...base,
    event_id: eventId,
    aggregate_id: ids.question,
    ...eventOverrides,
    event_type: 'attempt.submitted',
    payload: {
      attempt_id: eventId,
      question_version: 1,
      content_hash: 'a'.repeat(64),
      subject_id: 'accounting',
      chapter_id: '10000000-0000-4000-8000-000000000007',
      question_type: 'single_choice',
      max_score: 10,
      session_id: null,
      mode: 'practice',
      answer: { selected_option: 'A' },
      correct: true,
      score: 10,
      duration_ms: 1000,
      ...((payloadOverrides as Record<string, unknown> | undefined) ?? {}),
    },
  } as AttemptSubmittedEvent
}

export function finalized(overrides: Record<string, unknown> = {}): SessionFinalizedEvent {
  const { payload: payloadOverrides, ...eventOverrides } = overrides
  return {
    ...base,
    event_id: '10000000-0000-4000-8000-000000000010',
    aggregate_id: ids.session,
    ...eventOverrides,
    event_type: 'session.finalized',
    payload: {
      bank_release: 'b'.repeat(64),
      subject_id: 'accounting',
      mode: 'exam',
      exam_id: '10000000-0000-4000-8000-000000000008',
      config_version: 1,
      questions: [{ question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 1000, answer: { status: 'answered', attempt_id: ids.attempt, answer: { selected_option: 'A' } } }],
      position: 0,
      final_reason: 'manual',
      final_at: '2026-12-01T00:00:00.000Z',
      ...((payloadOverrides as Record<string, unknown> | undefined) ?? {}),
    },
  } as SessionFinalizedEvent
}

export function checkpoint(overrides: Record<string, unknown> = {}): SessionCheckpointedEvent {
  const { payload: payloadOverrides, ...eventOverrides } = overrides
  return {
    ...base,
    event_id: '10000000-0000-4000-8000-000000000020',
    aggregate_id: ids.session,
    ...eventOverrides,
    event_type: 'session.checkpointed',
    payload: {
      bank_release: 'b'.repeat(64),
      subject_id: 'accounting',
      mode: 'practice',
      exam_id: null,
      config_version: null,
      questions: [{ question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 0, draft: null }],
      position: 0,
      checkpoint_client_at: '2026-12-01T00:00:00.000Z',
      remaining_ms: 0,
      ...((payloadOverrides as Record<string, unknown> | undefined) ?? {}),
    },
  } as SessionCheckpointedEvent
}

export async function withValidHash<T extends StudyEvent>(event: T): Promise<T> {
  const input = Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'event_hash' && key !== 'server_at')) as NewStudyEvent
  return await createEvent(input) as T
}

export const withValidHashes = async <T extends StudyEvent>(events: readonly T[]): Promise<T[]> => await Promise.all(events.map((event) => withValidHash(event)))

export async function projectFixtures(events: readonly StudyEvent[]) {
  const hashed = await Promise.all(events.map(async (event) => await withValidHash(event)))
  return await projectEvents(hashed)
}

export const question: Question = {
  id: ids.question,
  version: 1,
  subject_id: 'accounting',
  chapter_id: '10000000-0000-4000-8000-000000000007',
  type: 'single_choice',
  difficulty: 2,
  tags: [],
  stem: 'test',
  term_ids: [],
  source: { kind: 'original_example', label: 'original' },
  assets: [],
  max_score: 10,
  options: [{ id: 'A', text: 'A' }, { id: 'B', text: 'B' }],
  answer: 'A',
  analysis: 'analysis',
}

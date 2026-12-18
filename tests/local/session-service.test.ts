import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'

import { finalized, ids, withValidHash } from '../domain/fixtures.ts'
import { SessionService } from '@/data/local/session-service.ts'
import type { SessionQuestionDefinition } from '@/data/local/session-service.ts'

import { openStore } from './helpers.ts'

function id(index: number, prefix = '4'): string {
  return `${prefix}${String(index).padStart(7, '0')}-0000-4000-8000-${String(index + 1).padStart(12, '0')}`
}

function question(index: number): SessionQuestionDefinition {
  return {
    question_id: id(index),
    version: 1,
    content_hash: index.toString(16).padStart(64, '0'),
    question_type: index === 0 ? 'multiple_choice' : index === 1 ? 'subjective' : 'single_choice',
    chapter_id: '10000000-0000-4000-8000-000000000007',
    max_score: 2,
    correct_answer: index === 0 ? ['A'] : index === 1 ? undefined : 'A',
  }
}

const release = 'b'.repeat(64)

describe('session service', () => {

  it('starts new practice sessions in question type order, preserving the order within each type', async () => {
    const sessions = new SessionService(await openStore())
    const questions = [question(1), question(3), question(0), question(2)]
    const created = await sessions.createSession({ mode: 'practice', bank_release: release, subject_id: 'accounting', questions })

    expect(created.payload.questions.map(({ question_id }) => question_id)).toEqual([id(3), id(2), id(0), id(1)])
    expect(questions.map(({ question_id }) => question_id)).toEqual([id(1), id(3), id(0), id(2)])
  })

  it('preserves the selection order across types for automatically assembled practice', async () => {
    const sessions = new SessionService(await openStore())
    const questions = [question(1), question(3), question(0)]
    const created = await sessions.createSession({
      mode: 'practice', bank_release: release, subject_id: 'accounting', questions, preserve_question_order: true,
    })
    const resumed = await sessions.resumeSession(created.aggregate_id, questions)

    expect(resumed.checkpoint?.questions.map(({ question_id }) => question_id)).toEqual([id(1), id(3), id(0)])
    expect(resumed.checkpoint?.position).toBe(1)
  })

  it('grades the actual objective answer instead of trusting a static result', async () => {
    const store = await openStore()
    const sessions = new SessionService(store)
    const questions = [{ ...question(2), correct_answer: 'A' }]
    await sessions.createSession({ session_id: ids.session, mode: 'practice', bank_release: release, subject_id: 'accounting', questions, client_at: '2026-12-01T00:00:00.000Z' })

    const result = await sessions.finalizeSession({
      session_id: ids.session,
      questions,
      drafts: [{ question_id: id(2), duration_ms: 100, draft: { selected_option: 'B' } }],
      reason: 'manual',
      final_at: '2026-12-01T00:00:02.000Z',
    })

    expect(result.attempts[0]?.payload).toMatchObject({ correct: false, score: 0 })
  })
  it('finalizes 100 questions atomically, skips blank answers and is read-only thereafter', async () => {
    const store = await openStore()
    const sessions = new SessionService(store)
    const questions = Array.from({ length: 100 }, (_, index) => question(index))
    const created = await sessions.createSession({ session_id: ids.session, mode: 'exam', exam_id: '10000000-0000-4000-8000-000000000008', config_version: 1, bank_release: release, subject_id: 'accounting', remaining_ms: 60_000, questions, client_at: '2026-12-01T00:00:00.000Z' })
    expect(created.payload.questions).toHaveLength(100)
    const drafts = questions.map((item, index) => ({
      question_id: item.question_id,
      duration_ms: 1000 + index,
      draft: index === 0 ? { selected_options: [] } : index === 1 ? { text: '' } as const : { selected_option: 'A' },
    }))
    await sessions.saveCheckpoint({ session_id: ids.session, questions: drafts, position: 99, client_at: '2026-12-01T00:00:10.000Z' })
    const result = await sessions.finalizeSession({ session_id: ids.session, questions, reason: 'manual', final_at: '2026-12-01T00:01:00.000Z' })
    expect(result.attempts).toHaveLength(98)
    expect(result.final.payload.questions.filter((item) => item.answer.status === 'unanswered')).toHaveLength(2)
    const repeated = await sessions.finalizeSession({ session_id: ids.session, questions, reason: 'timeout', final_at: '2026-12-01T00:02:00.000Z' })
    expect(repeated.alreadyFinalized).toBe(true)
    expect(repeated.final.event_id).toBe(result.final.event_id)
    expect(await sessions.saveCheckpoint({ session_id: ids.session, questions: drafts, position: 0 })).toBeNull()
    expect(await store.getAllEvents()).toHaveLength(101) // create, checkpoint, 98 attempts, final
    expect(await store.listOutbox()).toHaveLength(100) // latest checkpoint + attempts + final
    const projection = await store.getProjection()
    expect(projection?.sessions[ids.session]?.status).toBe('finalized')
    expect(projection?.sessions[ids.session]?.incomplete).toBe(false)
  })

  it('creates and resumes practice sessions with complete ordered state', async () => {
    const store = await openStore()
    const sessions = new SessionService(store)
    await sessions.createSession({ session_id: ids.session, mode: 'practice', bank_release: release, subject_id: 'accounting', questions: [question(2)], client_at: '2026-12-01T00:00:00.000Z' })
    await sessions.saveCheckpoint({ session_id: ids.session, questions: [{ question_id: id(2), duration_ms: 3456, draft: { selected_option: 'A' } }], position: 0, client_at: '2026-12-01T00:00:05.000Z' })
    const resumed = await sessions.resumeSession(ids.session, [question(2)], new Date('2026-12-01T00:00:10.000Z'))
    expect(resumed.remaining_ms).toBe(0)
    expect(resumed.checkpoint?.questions[0]).toMatchObject({ duration_ms: 3456, draft: { selected_option: 'A' } })
    expect(resumed.finalized).toBeNull()
  })

  it('uses independent random IDs for two devices and preserves both finalization histories', async () => {
    const a = await openStore({ deviceId: ids.device })
    const b = await openStore({ deviceId: '50000000-0000-4000-8000-000000000002' })
    const sessionsA = new SessionService(a)
    const sessionsB = new SessionService(b)
    const questions = [question(2)]
    const created = await sessionsA.createSession({ session_id: ids.session, mode: 'exam', exam_id: '10000000-0000-4000-8000-000000000008', bank_release: release, subject_id: 'accounting', remaining_ms: 60_000, questions, client_at: '2026-12-01T00:00:00.000Z' })
    await b.appendEvents([created], { source: 'sync', enqueue: false })
    const draftsA = [{ question_id: id(2), duration_ms: 100, draft: { selected_option: 'A' } }]
    const draftsB = [{ question_id: id(2), duration_ms: 200, draft: { selected_option: 'B' } }]
    const finalA = await sessionsA.finalizeSession({ session_id: ids.session, questions, drafts: draftsA, reason: 'manual', final_at: '2026-12-01T00:00:02.000Z' })
    const finalB = await sessionsB.finalizeSession({ session_id: ids.session, questions, drafts: draftsB, reason: 'manual', final_at: '2026-12-01T00:00:02.000Z' })
    expect(finalA.final.event_id).not.toBe(finalB.final.event_id)
    expect(finalA.attempts[0]?.event_id).not.toBe(finalB.attempts[0]?.event_id)
    await a.appendEvents(await b.getAllEvents(), { source: 'sync', enqueue: false })
    await b.appendEvents(await a.getAllEvents(), { source: 'sync', enqueue: false })
    const projectionA = await a.getProjection()
    const projectionB = await b.getProjection()
    const expectedFinal = [finalA.final, finalB.final].sort((left, right) => left.event_id.localeCompare(right.event_id))[0]?.event_id
    expect(projectionA?.sessions[ids.session]?.final_event_id).toBe(expectedFinal)
    expect(projectionB?.sessions[ids.session]?.final_event_id).toBe(expectedFinal)
    expect(projectionA?.validEvents.filter((event) => event.event_type === 'attempt.submitted')).toHaveLength(2)
    expect(projectionA?.validEvents.filter((event) => event.event_type === 'session.finalized')).toHaveLength(2)
  })

  it('rolls back already-written attempts and final together, then retries successfully', async () => {
    let fail = false
    let observed: number[] = []
    const store = await openStore({ faults: { beforeCommit: async () => {
      if (fail) {
        observed = [await store.db.events.count(), await store.db.outbox.count()]
        throw new Error('finalization commit failed')
      }
    } } })
    const sessions = new SessionService(store)
    const questions = [question(2), question(3)]
    await sessions.createSession({ session_id: ids.session, mode: 'exam', exam_id: '10000000-0000-4000-8000-000000000008', bank_release: release, subject_id: 'accounting', remaining_ms: 60_000, questions, client_at: '2026-12-01T00:00:00.000Z' })
    await sessions.saveCheckpoint({ session_id: ids.session, questions: questions.map((item) => ({ question_id: item.question_id, duration_ms: 100, draft: { selected_option: 'A' } })), position: 1, client_at: '2026-12-01T00:00:01.000Z' })
    const beforeEvents = await store.getAllEvents()
    const beforeOutbox = await store.listOutbox()
    fail = true
    await expect(sessions.finalizeSession({ session_id: ids.session, questions, reason: 'manual', final_at: '2026-12-01T00:00:02.000Z' })).rejects.toThrow('finalization commit failed')
    expect(observed).toEqual([beforeEvents.length + 3, beforeOutbox.length + 3])
    expect(await store.getAllEvents()).toEqual(beforeEvents)
    expect(await store.listOutbox()).toEqual(beforeOutbox)
    expect((await store.getProjection())?.sessions[ids.session]?.status).toBe('active')
    fail = false
    const retried = await sessions.finalizeSession({ session_id: ids.session, questions, reason: 'manual', final_at: '2026-12-01T00:00:02.000Z' })
    expect(retried.attempts).toHaveLength(2)
    expect((await store.getProjection())?.sessions[ids.session]?.status).toBe('finalized')
    expect(await store.getAllEvents()).toHaveLength(beforeEvents.length + 3)
  })

  it('returns a final payload and the last valid checkpoint without confusing their types', async () => {
    const store = await openStore()
    const sessions = new SessionService(store)
    const questions = [question(2)]
    await sessions.createSession({ session_id: ids.session, mode: 'exam', exam_id: '10000000-0000-4000-8000-000000000008', bank_release: release, subject_id: 'accounting', remaining_ms: 60_000, questions, client_at: '2026-12-01T00:00:00.000Z' })
    await sessions.finalizeSession({ session_id: ids.session, questions, reason: 'manual', final_at: '2026-12-01T00:00:02.000Z' })
    const recovered = await sessions.resumeSession(ids.session, questions, new Date('2026-12-01T00:00:03.000Z'))
    expect(recovered.finalized?.payload.final_reason).toBe('manual')
    expect(recovered.checkpoint).not.toBeNull()
    expect(recovered.checkpoint).not.toHaveProperty('final_reason')
    expect(recovered.checkpoint?.questions).toHaveLength(1)

    const finalOnly = await openStore()
    const final = await withValidHash(finalized({ event_id: '50000000-0000-4000-8000-000000000099', aggregate_id: ids.session, payload: { questions: [{ question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 0, answer: { status: 'unanswered' } }] } }))
    await finalOnly.appendEvents([final], { source: 'sync', enqueue: false })
    const withoutCheckpoint = await new SessionService(finalOnly).resumeSession(ids.session, [])
    expect(withoutCheckpoint.checkpoint).toBeNull()
    expect(withoutCheckpoint.finalized?.event_id).toBe(final.event_id)
  })

  it('uses the same idempotent finalization for timeout recovery', async () => {
    const store = await openStore()
    const sessions = new SessionService(store)
    await sessions.createSession({ session_id: ids.session, mode: 'exam', exam_id: '10000000-0000-4000-8000-000000000008', bank_release: release, subject_id: 'accounting', remaining_ms: 5000, questions: [question(2)], client_at: '2026-12-01T00:00:00.000Z' })
    const recovered = await sessions.resumeSession(ids.session, [question(2)], new Date('2026-12-01T00:00:06.000Z'))
    expect(recovered.finalized?.payload.final_reason).toBe('timeout')
    expect(recovered.finalized?.payload.questions[0]?.answer.status).toBe('unanswered')
    const again = await sessions.resumeSession(ids.session, [question(2)], new Date('2026-12-01T00:00:07.000Z'))
    expect(again.finalized?.event_id).toBe(recovered.finalized?.event_id)
    expect(await store.getAllEvents()).toHaveLength(2)
  })
})

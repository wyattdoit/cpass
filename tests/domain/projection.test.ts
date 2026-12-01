import { projectEvents } from '@/domain/projection'
import { computeStats } from '@/domain/stats'
import type { StudyEvent } from '@/domain/events'
import { finalized, ids, submitted, checkpoint } from './fixtures'

function examPair() {
  const attempt = submitted({ payload: { session_id: ids.session, mode: 'exam' } })
  return [attempt, finalized()] as const
}

describe('deterministic projection', () => {
  it('is invariant under reverse and permutation arrival', () => {
    const [attempt, final] = examPair()
    const forward = projectEvents([attempt, final])
    expect(projectEvents([final, attempt])).toEqual(forward)
    expect(forward.sessions[ids.session]?.status).toBe('finalized')
  })
  it.each([false, true])('counts only the earliest valid finalization (reverse=%s)', (reverse) => {
    const a = submitted({ payload: { session_id: ids.session, mode: 'exam' } })
    const af = finalized()
    const b = submitted({ event_id: '20000000-0000-4000-8000-000000000005', device_id: '20000000-0000-4000-8000-000000000002', client_at: '2026-12-01T00:01:00.000Z', payload: { session_id: ids.session, mode: 'exam', answer: { selected_option: 'B' }, correct: false, score: 0 } })
    const bf = finalized({ event_id: '20000000-0000-4000-8000-000000000010', client_at: '2026-12-01T00:01:00.000Z', payload: { final_at: '2026-12-01T00:01:00.000Z', questions: [{ question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 1, answer: { status: 'answered', attempt_id: b.event_id, answer: { selected_option: 'B' } } }] } })
    const events = reverse ? [bf, b, af, a] : [a, af, b, bf]
    expect(projectEvents(events).effectiveAttempts.map((item) => item.event_id)).toEqual([a.event_id])
    expect(computeStats(events, [ids.question]).objective_correct_rate).toBe(1)
    expect(computeStats(events, [ids.question]).unmastered_question_ids).toEqual([])
  })
  it('uses event_id to choose same-timestamp concurrent finalizations', () => {
    const a = submitted({ payload: { session_id: ids.session, mode: 'exam' } })
    const af = finalized()
    const b = submitted({ event_id: '20000000-0000-4000-8000-000000000005', device_id: '20000000-0000-4000-8000-000000000002', payload: { session_id: ids.session, mode: 'exam', answer: { selected_option: 'B' }, correct: false, score: 0 } })
    const bf = finalized({ event_id: '20000000-0000-4000-8000-000000000010', payload: { questions: [{ question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 1, answer: { status: 'answered', attempt_id: b.event_id, answer: { selected_option: 'B' } } }] } })
    for (const events of [[a, af, b, bf], [bf, b, af, a]]) {
      const projection = projectEvents(events)
      expect(projection.sessions[ids.session]?.final_event_id).toBe(af.event_id)
      expect(computeStats(events, [ids.question]).objective_correct_rate).toBe(1)
    }
  })
  it('recomputes when an earlier finalization arrives late', () => {
    const [a, af] = examPair()
    const c = submitted({ event_id: '30000000-0000-4000-8000-000000000005', client_at: '2025-01-01T00:00:00.000Z', payload: { session_id: ids.session, mode: 'exam' } })
    const cf = finalized({ event_id: '30000000-0000-4000-8000-000000000010', client_at: '2025-01-01T00:00:00.000Z', payload: { final_at: '2025-01-01T00:00:00.000Z', questions: [{ question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 1, answer: { status: 'answered', attempt_id: c.event_id, answer: { selected_option: 'A' } } }] } })
    expect(projectEvents([a, af, cf, c]).effectiveAttempts.map((item) => item.event_id)).toEqual([c.event_id])
  })
  it('never reopens a finalized session', () => {
    const [attempt, final] = examPair()
    const lateCheckpoint = checkpoint({ event_id: ids.device, client_at: '2026-12-02T00:00:00.000Z', payload: { checkpoint_client_at: '2026-12-02T00:00:00.000Z', remaining_ms: 10 } })
    expect(projectEvents([lateCheckpoint as StudyEvent, attempt, final]).sessions[ids.session]?.status).toBe('finalized')
    expect(projectEvents([attempt, final, lateCheckpoint as StudyEvent]).sessions[ids.session]?.status).toBe('finalized')
  })
  it('marks a missing linked attempt incomplete, never unanswered', () => {
    expect(projectEvents([finalized()]).sessions[ids.session]?.questions[0]?.status).toBe('incomplete')
  })
  it('uses business ordering for favorite and complete plan snapshots', () => {
    const [attempt] = examPair()
    const older = { ...attempt, event_id: '20000000-0000-4000-8000-000000000005', event_type: 'favorite.changed' as const, payload: { favorite: true, question_version: 1, content_hash: 'a'.repeat(64) } }
    const newer = { ...older, event_id: '30000000-0000-4000-8000-000000000005', client_at: '2026-12-02T00:00:00.000Z', payload: { favorite: false, question_version: 2, content_hash: 'b'.repeat(64) } }
    expect(projectEvents([newer, older]).favorites[ids.question]).toBe(false)
    expect(projectEvents([older, newer]).favorites[ids.question]).toBe(false)
  })
  it('does not inherit old full self grade after a new attempt', () => {
    const old = submitted({ payload: { question_type: 'subjective', answer: { text: 'old' }, correct: null, score: 0 } })
    const grade = { ...old, event_id: ids.device, event_type: 'attempt.self_graded' as const, client_at: '2026-12-01T00:01:00.000Z', payload: { attempt_id: old.event_id, self_score: 10, max_score: 10, rubric_results: [] } }
    const fresh = submitted({ event_id: '20000000-0000-4000-8000-000000000005', client_at: '2026-12-01T00:02:00.000Z', payload: { question_type: 'subjective', answer: { text: 'new' }, correct: null, score: 0 } })
    expect(projectEvents([grade, fresh, old]).questions[ids.question]).toMatchObject({ status: 'pending_self_grading', mastery: 'unmastered' })
  })
})

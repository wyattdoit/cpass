import { canonicalJson } from '@/domain/canonical'
import { StudyEventSchema } from '@/domain/events'
import { projectVerifiedEvents } from '@/domain/projection'
import { checkpoint, finalized, ids, submitted } from './fixtures'

describe('event invariant counterexamples', () => {
  it('quarantines every conflicting variant of an event id in either arrival order', () => {
    const original = submitted()
    const tampered = submitted({ payload: { score: 0, correct: false } })
    expect(canonicalJson(original)).not.toBe(canonicalJson(tampered))
    for (const events of [[original, tampered], [tampered, original]]) {
      const projection = projectVerifiedEvents(events)
      expect(projection.effectiveAttempts).toEqual([])
      expect(projection.conflictingEventIds).toEqual([ids.attempt])
      expect(projection.validEvents).toEqual([])
    }
    const duplicate = projectVerifiedEvents([original, structuredClone(original)])
    expect(duplicate.conflictingEventIds).toEqual([])
    expect(duplicate.effectiveAttempts).toHaveLength(1)
  })

  it('deduplicates local/server copies using only hashable content', () => {
    const local = submitted()
    const server = { ...structuredClone(local), event_hash: 'f'.repeat(64), server_at: '2026-12-01 08:00:00.123456+00' }
    expect(projectVerifiedEvents([local, server])).toEqual(projectVerifiedEvents([server, local]))
    for (const events of [[local, server], [server, local]]) {
      const projection = projectVerifiedEvents(events)
      expect(projection.conflictingEventIds).toEqual([])
      expect(projection.validEvents).toHaveLength(1)
      expect(projection.effectiveAttempts).toHaveLength(1)
    }
  })

  it('requires session mode metadata and valid exam references', () => {
    for (const event of [checkpoint(), finalized()]) {
      expect(StudyEventSchema.safeParse({ ...event, payload: { ...event.payload, mode: undefined } }).success).toBe(false)
      expect(StudyEventSchema.safeParse({ ...event, payload: { ...event.payload, mode: 'practice', exam_id: ids.session, config_version: 1 } }).success).toBe(false)
    }
    expect(StudyEventSchema.safeParse(checkpoint({ payload: { mode: 'exam', exam_id: null, config_version: null } })).success).toBe(false)
    expect(StudyEventSchema.safeParse(checkpoint({ payload: { mode: 'practice', exam_id: ids.session, config_version: 1 } })).success).toBe(false)
  })

  it('rejects duplicate question and selected option ids in checkpoint/final snapshots', () => {
    const q = { question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 0 }
    expect(StudyEventSchema.safeParse(checkpoint({ payload: { questions: [{ ...q, draft: null }, { ...q, draft: null }] } })).success).toBe(false)
    expect(StudyEventSchema.safeParse(checkpoint({ payload: { questions: [{ ...q, draft: { selected_options: ['A', 'A'] } }] } })).success).toBe(false)
    expect(StudyEventSchema.safeParse(finalized({ payload: { questions: [{ ...q, answer: { status: 'unanswered' } }, { ...q, answer: { status: 'unanswered' } }] } })).success).toBe(false)
  })

  it('requires final answer snapshots and all attempt identity fields before counting', () => {
    const final = finalized()
    const answered = final.event_type === 'session.finalized' ? final.payload.questions[0]?.answer : null
    expect(StudyEventSchema.safeParse(finalized({ payload: { questions: [{ ...final.payload.questions[0], answer: { status: 'answered', attempt_id: ids.attempt } }] } })).success).toBe(false)
    expect(answered).toMatchObject({ answer: { selected_option: 'A' } })
    const attempt = submitted({ payload: { session_id: ids.session, mode: 'exam' } })
    for (const mismatch of [
      { aggregate_id: ids.device, payload: { session_id: ids.session, mode: 'exam' } },
      { payload: { session_id: ids.session, mode: 'exam', question_version: 2 } },
      { payload: { session_id: ids.session, mode: 'exam', content_hash: 'b'.repeat(64) } },
    ]) {
      const wrong = submitted(mismatch)
      expect(projectVerifiedEvents([wrong, final]).effectiveAttempts, JSON.stringify(mismatch)).toEqual([])
    }
    expect(projectVerifiedEvents([attempt, final]).effectiveAttempts.map((event) => event.event_id)).toEqual([ids.attempt])
  })

  it('ignores self grades with wrong aggregate or max score', () => {
    const attempt = submitted({ payload: { question_type: 'subjective', answer: { text: 'answer' }, correct: null, score: 0 } })
    const grade = { ...attempt, event_id: ids.device, event_type: 'attempt.self_graded' as const, payload: { attempt_id: ids.attempt, self_score: 10, max_score: 10, rubric_results: [] } }
    expect(projectVerifiedEvents([attempt, grade]).latestSelfGrades[ids.attempt]).toBeDefined()
    expect(projectVerifiedEvents([attempt, { ...grade, aggregate_id: ids.session }]).latestSelfGrades[ids.attempt]).toBeUndefined()
    expect(projectVerifiedEvents([attempt, { ...grade, payload: { ...grade.payload, max_score: 20 } }]).latestSelfGrades[ids.attempt]).toBeUndefined()
  })

  it('allows practice attempts to reference a practice session but requires exam linkage', () => {
    expect(StudyEventSchema.safeParse(submitted({ payload: { mode: 'practice', session_id: ids.session } })).success).toBe(true)
    expect(StudyEventSchema.safeParse(submitted({ payload: { mode: 'exam', session_id: null } })).success).toBe(false)
  })

  it('rejects attempts and answered finals for empty multiple-choice selections', () => {
    expect(StudyEventSchema.safeParse(submitted({ payload: { question_type: 'multiple_choice', answer: { selected_options: [] }, correct: false, score: 0 } })).success).toBe(false)
    const final = finalized()
    const question = final.payload.questions[0]
    expect(StudyEventSchema.safeParse(finalized({ payload: { questions: [{ ...question, answer: { status: 'answered', attempt_id: ids.attempt, answer: { selected_options: [] } } }] } })).success).toBe(false)
  })

  it('accepts server timestamptz independently of strict hashed client_at', () => {
    const event = { ...submitted(), server_at: '2026-12-01 08:00:00.123456+00' }
    expect(StudyEventSchema.safeParse(event).success).toBe(true)
    expect(StudyEventSchema.safeParse({ ...event, client_at: '2026-12-01T00:00:00+00:00' }).success).toBe(false)
  })
})

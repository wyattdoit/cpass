import { advanceExamClock, createTimeoutFinalization, examDeadline, recoverRemainingMs } from '@/domain/exam'
import { ids } from './fixtures'


describe('exam clock', () => {
  it('derives deadline and remaining across refresh/close', () => {
    expect(examDeadline('2026-12-01T00:00:00.000Z', 60000)).toBe('2026-12-01T00:01:00.000Z')
    expect(recoverRemainingMs('2026-12-01T00:00:00.000Z', 60000, '2026-12-01T00:00:30.000Z')).toBe(30000)
    expect(recoverRemainingMs('2026-12-01T00:00:00.000Z', 60000, '2026-12-01T00:02:00.000Z')).toBe(0)
  })
  it('accumulates visible active time only and stops after 120 seconds idle', () => {
    const state = { accumulated_ms: 1000, last_at: 0, idle_ms: 0, hidden: false }
    expect(advanceExamClock(state, { now: 10000, hidden: false, active: true }).accumulated_ms).toBe(11000)
    expect(advanceExamClock({ ...state, hidden: true }, { now: 10000, hidden: true, active: true }).accumulated_ms).toBe(1000)
    expect(advanceExamClock(state, { now: 200000, hidden: false, active: false }).accumulated_ms).toBe(121000)
  })
  it('excludes both sides of visibility transitions', () => {
    const visible = { accumulated_ms: 0, last_at: 0, idle_ms: 0, hidden: false }
    const hidden = { ...visible, hidden: true }
    expect(advanceExamClock(hidden, { now: 10000, hidden: false, active: true }).accumulated_ms).toBe(0)
    expect(advanceExamClock(visible, { now: 10000, hidden: true, active: true }).accumulated_ms).toBe(10000)
    expect(advanceExamClock(hidden, { now: 10000, hidden: true, active: true }).accumulated_ms).toBe(0)
  })
  it('builds timeout payload with answered/unanswered discriminated union', () => {
    const payload = createTimeoutFinalization({ bank_release: 'a'.repeat(64), subject_id: 'accounting', mode: 'exam', exam_id: ids.session, config_version: 1, position: 0, final_at: '2026-12-01T00:00:00.000Z', questions: [{ question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 1, attempt_id: ids.attempt, answer: { selected_options: [] } }] })
    expect(payload).toMatchObject({ final_reason: 'timeout', questions: [{ answer: { status: 'unanswered' } }] })
  })
})

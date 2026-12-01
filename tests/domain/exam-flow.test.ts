import { gradeExam } from '@/domain/grading'
import { StudyEventSchema } from '@/domain/events'
import type { SessionFinalizedEvent } from '@/domain/events'
import { projectEvents } from '@/domain/projection'
import { computeStats } from '@/domain/stats'
import { base, ids, submitted, withValidHash } from './fixtures'

const q2 = '20000000-0000-4000-8000-000000000004'
const q3 = '30000000-0000-4000-8000-000000000004'

describe('timeout exam integration', () => {
  it('scores one correct of three 10-point questions as 10/30 with two unanswered', async () => {
    const attempt = submitted({ payload: { session_id: ids.session, mode: 'exam', duration_ms: 1 } })
    const final = {
      ...base,
      event_id: '40000000-0000-4000-8000-000000000010',
      event_type: 'session.finalized',
      aggregate_id: ids.session,
      payload: {
        bank_release: 'b'.repeat(64), subject_id: 'accounting', mode: 'exam', exam_id: '10000000-0000-4000-8000-000000000008', config_version: 1,
        position: 2, final_reason: 'timeout', final_at: base.client_at,
        questions: [
          { question_id: ids.question, version: 1, content_hash: 'a'.repeat(64), duration_ms: 1, answer: { status: 'answered', attempt_id: ids.attempt, answer: { selected_option: 'A' } } },
          { question_id: q2, version: 1, content_hash: 'b'.repeat(64), duration_ms: 0, answer: { status: 'unanswered' } },
          { question_id: q3, version: 1, content_hash: 'c'.repeat(64), duration_ms: 0, answer: { status: 'unanswered' } },
        ],
      },
    }
    expect(StudyEventSchema.safeParse(final).success).toBe(true)
    expect(gradeExam([
      { question_id: ids.question, question_type: 'single_choice', max_score: 10, answer: { selected_option: 'A' }, correct_answer: 'A' },
      { question_id: q2, question_type: 'single_choice', max_score: 10, answer: null, correct_answer: 'A' },
      { question_id: q3, question_type: 'subjective', max_score: 10, answer: { text: '  ' } },
    ])).toMatchObject({ score: 10, max_score: 30, answered: 1, unanswered: [q2, q3], pending_self_grading: 0 })
    const verifiedAttempt = await withValidHash(attempt)
    const verifiedFinal = await withValidHash(final as SessionFinalizedEvent)
    for (const events of [[verifiedAttempt, verifiedFinal], [verifiedFinal, verifiedAttempt]]) {
      const projection = await projectEvents(events)
      const stats = await computeStats(events, [ids.question, q2, q3])
      expect(stats.attempt_count).toBe(1)
      expect(stats.objective_correct_rate).toBe(1)
      expect(stats.pending_self_grading_attempts).toBe(0)
      expect(projection.sessions[ids.session]?.questions.map((q) => q.status)).toEqual(['answered', 'unanswered', 'unanswered'])
      expect(stats.unmastered_question_ids).toEqual([])
    }
  })
})

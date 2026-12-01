import { planDay } from '@/domain/planner'
import { computeStats, shanghaiDate, studyStreak, weeklyTrend } from '@/domain/stats'
import type { AttemptSelfGradedEvent, PlanChangedEvent } from '@/domain/events'
import { projectVerifiedEvents } from '@/domain/projection'
import { finalized, ids, submitted, withValidHashes } from './fixtures'

describe('Shanghai study days', () => {
  it('uses Asia/Shanghai rather than UTC day', async () => {
    expect(shanghaiDate('2026-12-01T16:00:00.000Z')).toBe('2026-12-02')
    const days = await withValidHashes([submitted({ client_at: '2026-12-01T15:59:59.000Z' }), submitted({ event_id: ids.device, client_at: '2026-12-01T16:00:00.000Z' })])
    expect(await studyStreak(days, '2026-12-02')).toBe(2)
    expect(await weeklyTrend(await withValidHashes([submitted()]), '2026-12-01')).toHaveLength(7)
  })
})

describe('shared effective-attempt statistics', () => {
  it('caps duration, counts pending attempts and keeps withdrawn history separate', async () => {
    const first = submitted({ payload: { question_type: 'subjective', answer: { text: 'first' }, correct: null, score: 0, duration_ms: 4_000_000 } })
    const second = submitted({ event_id: '20000000-0000-4000-8000-000000000005', payload: { question_type: 'subjective', answer: { text: 'second' }, correct: null, score: 0, duration_ms: 4_000_000 } })
    const grade = { ...first, event_id: ids.device, event_type: 'attempt.self_graded', payload: { attempt_id: first.event_id, self_score: 5, max_score: 10, rubric_results: [] } } as AttemptSelfGradedEvent
    const stats = await computeStats(await withValidHashes([second, grade, first]), ['other'])
    expect(stats).toMatchObject({ attempt_count: 2, pending_self_grading_attempts: 1, subjective_score_rate: 0.5, duration_ms: 7_200_000, historical_question_ids: [ids.question], withdrawn_question_ids: [ids.question], current_coverage: 0 })
  })
})

describe('deterministic planner', () => {
  it('allocates unique new and unmastered wrong questions without padding', () => {
    const plan = { plan_id: ids.plan, exam_date: '2027-01-01', subject_ids: ['accounting' as const], daily_new_questions: 3, daily_review_questions: 3, plan_version: 1, exam_schedule: [{ exam_id: ids.session, scheduled_date: '2026-11-30' }] }
    const result = planDay({ plan, currentQuestionIds: ['q1', 'q2', 'q3'], attemptedQuestionIds: ['q3'], unmasteredQuestionIds: ['q3'], projection: projectVerifiedEvents([]), today: '2026-12-01' })
    expect(result.new_question_ids).toEqual(['q1', 'q2'])
    expect(result.review_question_ids).toEqual(['q3'])
    expect(result.exams).toEqual([{ exam_id: ids.session, status: 'overdue' }])
    expect(result.exams).toHaveLength(1)
  })

  it('derives today and overdue exam completion from adopted final projections', () => {
    const attempt = submitted({ payload: { session_id: ids.session, mode: 'exam' } })
    const final = finalized({ payload: { exam_id: ids.session } })
    const projection = projectVerifiedEvents([final, attempt])
    for (const scheduled_date of ['2026-12-01', '2026-11-30']) {
      const plan = { plan_id: ids.plan, exam_date: '2027-01-01', subject_ids: ['accounting' as const], daily_new_questions: 0, daily_review_questions: 0, plan_version: 1, exam_schedule: [{ exam_id: ids.session, scheduled_date }] }
      expect(planDay({ plan, currentQuestionIds: [], attemptedQuestionIds: [], unmasteredQuestionIds: [], projection, today: '2026-12-01' }).exams).toEqual([])
    }
  })

  it('orders real complete plan.changed snapshots by timestamp then event id', () => {
    const common = { ...submitted(), aggregate_id: ids.plan, event_type: 'plan.changed' as const }
    const low = { ...common, event_id: '10000000-0000-4000-8000-000000000030', payload: { plan_id: ids.plan, exam_date: '2027-01-01', subject_ids: ['accounting' as const], daily_new_questions: 1, daily_review_questions: 2, plan_version: 1, exam_schedule: [] } }
    const high = { ...low, event_id: '20000000-0000-4000-8000-000000000030', payload: { ...low.payload, plan_version: 2, daily_new_questions: 9 } }
    for (const events of [[low, high], [high, low]]) expect(projectVerifiedEvents(events).plans[ids.plan]?.plan_version).toBe(2)
    const newer = { ...low, event_id: '00000000-0000-4000-8000-000000000030', client_at: '2026-12-02T00:00:00.000Z', payload: { ...low.payload, plan_version: 3 } }
    expect(projectVerifiedEvents([high as PlanChangedEvent, newer as PlanChangedEvent]).plans[ids.plan]?.plan_version).toBe(3)
  })
})

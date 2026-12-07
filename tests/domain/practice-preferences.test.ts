import { StudyEventSchema } from '@/domain/events'
import type { StudyEvent } from '@/domain/events'
import { projectEvents } from '@/domain/projection'
import { examCountdown } from '@/features/learning/question-utils'
import { base, ids, withValidHashes } from './fixtures'

function preference(overrides: Record<string, unknown> = {}): StudyEvent {
  const { payload, ...eventOverrides } = overrides
  return {
    ...base,
    event_id: ids.device,
    event_type: 'practice_preferences.changed',
    aggregate_id: ids.user,
    payload: { default_subject_id: 'accounting', default_question_count: 20 },
    ...eventOverrides,
    ...(payload ? { payload } : {}),
  } as StudyEvent
}

describe('practice preferences', () => {
  it('accepts only strict per-account preference events', () => {
    expect(StudyEventSchema.safeParse(preference()).success).toBe(true)
    for (const invalid of [
      preference({ schema_version: 2 }),
      preference({ aggregate_id: ids.plan }),
      preference({ payload: { default_subject_id: 'other', default_question_count: 20 } }),
      preference({ payload: { default_subject_id: 'accounting', default_question_count: 21 } }),
      preference({ payload: { default_subject_id: 'accounting', default_question_count: 20, extra: true } }),
    ]) expect(StudyEventSchema.safeParse(invalid).success).toBe(false)
  })

  it('projects the latest preference using deterministic business ordering', async () => {
    const older = preference({ payload: { default_subject_id: 'auditing', default_question_count: 50 } })
    const newer = preference({
      event_id: '20000000-0000-4000-8000-000000000002',
      client_at: '2026-12-02T00:00:00.000Z',
      payload: { default_subject_id: 'taxation', default_question_count: 100 },
    })
    const events = await withValidHashes([newer, older])
    expect((await projectEvents(events)).practicePreferences).toEqual({
      default_subject_id: 'taxation', default_question_count: 100,
    })
    expect((await projectEvents([...events].reverse())).practicePreferences).toEqual({
      default_subject_id: 'taxation', default_question_count: 100,
    })
  })
})

describe('exam countdown', () => {
  it('distinguishes future, current and past target dates', () => {
    expect(examCountdown('2026-12-17', '2026-12-07')).toBe('距离考试还有 10 天')
    expect(examCountdown('2026-12-07', '2026-12-07')).toBe('今天是目标考试日')
    expect(examCountdown('2026-12-05', '2026-12-07')).toBe('目标考试日已过 2 天')
  })
})

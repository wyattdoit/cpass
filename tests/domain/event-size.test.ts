import { describe, expect, it } from 'vitest'
import { canonicalJson, hashableEvent } from '@/domain/canonical'
import { StudyEventSchema } from '@/domain/events'

const user = '11111111-1111-1111-1111-111111111111'
const device = '00000000-0000-4000-8000-0000000000ef'
const clientAt = '2026-01-01T00:00:28.000Z'

function bytes(value: unknown): number {
  return new TextEncoder().encode(canonicalJson(value)).length
}

function selfGraded(eventId: string, rubricIdLength: number) {
  return {
    user_id: '10000000-0000-4000-8000-000000000001',
    event_id: eventId,
    event_hash: '0'.repeat(64),
    event_type: 'attempt.self_graded',
    aggregate_id: '00000000-0000-4000-8000-0000000000be',
    payload: {
      attempt_id: '00000000-0000-4000-8000-0000000000bd',
      self_score: 0,
      max_score: 1,
      rubric_results: [{ rubric_id: 'x'.repeat(rubricIdLength), score: 0 }],
    },
    schema_version: 1,
    device_id: device,
    client_at: clientAt,
  }
}

describe('study event 4 MiB canonical size', () => {
  it('matches the database byte count for a large legal plan.changed event', () => {
    const aggregateId = '00000000-0000-4000-8000-0000000000cc'
    const event = {
      user_id: user,
      event_id: '00000000-0000-4000-8000-000000000046',
      event_hash: '0'.repeat(64),
      event_type: 'plan.changed',
      aggregate_id: aggregateId,
      payload: {
        plan_id: aggregateId,
        exam_date: '2026-12-01',
        subject_ids: ['accounting'],
        daily_new_questions: 0,
        daily_review_questions: 0,
        plan_version: 1,
        exam_schedule: Array.from({ length: 51777 }, () => ({
          exam_id: '00000000-0000-4000-8000-0000000000cb',
          scheduled_date: '2026-01-01',
        })),
      },
      schema_version: 1,
      device_id: device,
      client_at: clientAt,
    }

    expect(bytes(event.payload)).toBe(4194127)
    expect(bytes(hashableEvent(event))).toBe(4194429)
  })

  it('accepts exactly 4 MiB and rejects one byte more', () => {
    const exact = selfGraded('00000000-0000-4000-8000-000000000047', 4193867)
    const over = selfGraded('00000000-0000-4000-8000-000000000048', 4193868)

    expect(bytes(hashableEvent(exact))).toBe(4194304)
    expect(bytes(hashableEvent(over))).toBe(4194305)

    expect(StudyEventSchema.safeParse(exact).success).toBe(true)
    expect(StudyEventSchema.safeParse(over).success).toBe(false)
  })
})
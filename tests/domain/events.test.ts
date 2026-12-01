import { StudyEventSchema, createEvent } from '@/domain/events'
import { eventHash, verifyEventHash } from '@/domain/canonical'
import { base, ids, submitted, finalized, checkpoint } from './fixtures'

describe('study event schemas', () => {
  it('accepts six strict event types and both readable schema versions', () => {
    for (const schema_version of [1, 2]) expect(StudyEventSchema.safeParse({ ...submitted(), schema_version }).success).toBe(true)
    expect(StudyEventSchema.safeParse({ ...submitted(), schema_version: 3 }).success).toBe(false)
    expect(StudyEventSchema.safeParse({ ...submitted(), extra: true }).success).toBe(false)
  })

  it('accepts all six event variants', () => {
    const common = { ...base, event_id: ids.device }
    const variants = [
      submitted(),
      finalized(),
      { ...common, event_type: 'attempt.self_graded', aggregate_id: ids.question, payload: { attempt_id: ids.attempt, self_score: 1, max_score: 10, rubric_results: [] } },
      { ...common, event_type: 'favorite.changed', aggregate_id: ids.question, payload: { favorite: true, question_version: 1, content_hash: 'a'.repeat(64) } },
      { ...common, event_type: 'plan.changed', aggregate_id: ids.plan, payload: { plan_id: ids.plan, exam_date: '2027-01-01', subject_ids: ['accounting'], daily_new_questions: 1, daily_review_questions: 1, plan_version: 1, exam_schedule: [] } },
      checkpoint(),
    ]
    for (const event of variants) expect(StudyEventSchema.safeParse(event).success).toBe(true)
  })
  it('requires submitted attempt_id to equal event_id and preserves classification snapshots', () => {
    expect(StudyEventSchema.safeParse({ ...submitted(), event_id: ids.device }).success).toBe(false)
    const event = StudyEventSchema.parse(submitted())
    expect(event.payload).toMatchObject({ question_version: 1, content_hash: 'a'.repeat(64), subject_id: 'accounting', max_score: 10 })
  })

  it('validates subjective answers, self score and rubric sum', () => {
    const subjective = submitted({ payload: { attempt_id: ids.attempt, question_type: 'subjective', answer: { text: ' answer ' }, correct: null, score: 0 } })
    expect(StudyEventSchema.safeParse(subjective).success).toBe(true)
    expect(StudyEventSchema.safeParse({ ...subjective, payload: { ...subjective.payload, answer: { text: 'answer' } } }).success).toBe(true)
    const grade = { ...base, event_id: ids.device, event_type: 'attempt.self_graded', aggregate_id: ids.question, payload: { attempt_id: ids.attempt, self_score: 8, max_score: 10, rubric_results: [{ rubric_id: 'r1', score: 8 }] } }
    expect(StudyEventSchema.safeParse(grade).success).toBe(true)
    expect(StudyEventSchema.safeParse({ ...grade, payload: { ...grade.payload, self_score: 11 } }).success).toBe(false)
    expect(StudyEventSchema.safeParse({ ...grade, payload: { ...grade.payload, self_score: 7, rubric_results: [{ rubric_id: 'r1', score: 11 }] } }).success).toBe(false)
  })

  it('rejects blank/overlong text and more than 100 session questions', () => {
    const blank = submitted({ payload: { question_type: 'subjective', answer: { text: '  ' }, correct: null, score: 0 } })
    expect(StudyEventSchema.safeParse(blank).success).toBe(false)
    const long = submitted({ payload: { question_type: 'subjective', answer: { text: '😀'.repeat(5001) }, correct: null, score: 0 } })
    expect(StudyEventSchema.safeParse(long).success).toBe(false)
    const session = { ...base, event_id: ids.device, event_type: 'session.checkpointed', aggregate_id: ids.session, payload: { bank_release: 'a'.repeat(64), subject_id: 'accounting', position: 0, checkpoint_client_at: base.client_at, remaining_ms: 100, questions: [] } }
    expect(StudyEventSchema.safeParse(session).success).toBe(false)
  })

  it('creates complete hashed events using injected ids and clock', async () => {
    const event = await createEvent({ ...submitted(), event_hash: undefined, event_id: ids.attempt } as never)
    expect(event.event_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(StudyEventSchema.parse(event)).toEqual(event)
  })

  it('normalizes trimmed subjective text before hashing and verifies the stored event', async () => {
    const source = submitted({ payload: { question_type: 'subjective', answer: { text: '  作答内容  ' }, correct: null, score: 0 } })
    const { event_hash: _hash, server_at: _server, ...input } = source
    void _hash
    void _server
    const event = await createEvent(input)
    expect(event.payload).toMatchObject({ answer: { text: '作答内容' } })
    expect(await verifyEventHash(event)).toBe(true)
    expect(event.event_hash).not.toBe(await eventHash({ ...event, payload: { ...event.payload, answer: { text: '  作答内容  ' } } }))
  })
})

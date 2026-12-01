import { canonicalJson } from '@/domain/canonical'
import { gradeExam } from '@/domain/grading'
import { projectEvents } from '@/domain/projection'
import { computeStats } from '@/domain/stats'
import { finalized, ids, submitted, withValidHash, checkpoint, projectFixtures } from './fixtures'

describe('projection validation quality gates', () => {
  it('isolates a bad declared hash without affecting other events', async () => {
    const valid = await withValidHash(submitted())
    const other = await withValidHash(submitted({ event_id: '20000000-0000-4000-8000-000000000005' }))
    const forged = { ...valid, event_hash: 'f'.repeat(64) }
    const result = await projectEvents([null, forged, other])
    expect(result.effectiveAttempts.map((event) => event.event_id)).toEqual([other.event_id])
    expect(result.invalidEventIds).toEqual(expect.arrayContaining([valid.event_id, 'invalid-index-0']))
  })

  it('keeps the valid copy of a local/server duplicate and rejects a forged lone copy', async () => {
    const valid = await withValidHash(submitted())
    const forged = { ...valid, event_hash: 'f'.repeat(64), server_at: '2026-12-01 08:00:00.123456+00' }
    const publicProjectionApi = await import('@/domain/projection')
    expect('projectVerifiedEvents' in publicProjectionApi).toBe(false)
    expect((await projectEvents([valid, forged])).effectiveAttempts).toHaveLength(1)
    expect((await projectEvents([forged])).effectiveAttempts).toEqual([])
    expect((await projectEvents([forged])).invalidEventIds).toContain(valid.event_id)
  })

  it('continues after arbitrary invalid input with stable index diagnostics', async () => {
    const valid = await withValidHash(submitted())
    const result = await projectEvents([null, {}, 7, { event_id: 42 }, valid])
    expect(result.invalidEventIds).toEqual(['invalid-index-0', 'invalid-index-1', 'invalid-index-2', 'invalid-index-3'])
    expect(result.effectiveAttempts).toHaveLength(1)
  })

  it('indexes many distinct sessions and retains each latest checkpoint', async () => {
    const events = Array.from({ length: 500 }, (_, index) => {
      const suffix = String(index + 100).padStart(12, '0')
      const aggregate_id = `50000000-0000-4000-8000-${suffix}`
      return [0, 1].map((position) => checkpoint({ aggregate_id, event_id: `60000000-0000-4000-8000-${String(index * 2 + position + 1).padStart(12, '0')}`, client_at: `2026-12-01T00:00:0${position}.000Z`, payload: { remaining_ms: position } }))
    }).flat()
    const projection = await projectFixtures(events)
    expect(Object.keys(projection.sessions)).toHaveLength(500)
    expect(Object.values(projection.sessions).every((session) => session.checkpoint?.remaining_ms === 1)).toBe(true)
  })

  it('requires final and attempt duration snapshots to match', async () => {
    const attempt = await withValidHash(submitted({ payload: { session_id: ids.session, mode: 'exam', duration_ms: 10 } }))
    const final = await withValidHash(finalized({ payload: { questions: [{ ...finalized().payload.questions[0], duration_ms: 11 }] } }))
    const projection = await projectEvents([attempt, final])
    expect(projection.effectiveAttempts).toEqual([])
    expect(projection.sessions[ids.session]?.questions[0]?.status).toBe('incomplete')
    expect((await computeStats([attempt, final], [ids.question])).attempt_count).toBe(0)
  })

  it('allows MAX_SAFE_INTEGER individually but throws instead of overflowing aggregates', async () => {
    const max = Number.MAX_SAFE_INTEGER
    const first = await withValidHash(submitted({ payload: { question_type: 'subjective', answer: { text: 'a' }, correct: null, score: 0, max_score: max, duration_ms: max } }))
    const second = await withValidHash(submitted({ event_id: '20000000-0000-4000-8000-000000000005', aggregate_id: ids.device, payload: { question_type: 'subjective', answer: { text: 'b' }, correct: null, score: 0, max_score: max, duration_ms: max } }))
    const firstGrade = await withValidHash({ ...first, event_id: '30000000-0000-4000-8000-000000000005', event_type: 'attempt.self_graded', payload: { attempt_id: first.event_id, self_score: max, max_score: max, rubric_results: [] } } as never)
    const secondGrade = await withValidHash({ ...second, event_id: '40000000-0000-4000-8000-000000000005', event_type: 'attempt.self_graded', payload: { attempt_id: second.event_id, self_score: max, max_score: max, rubric_results: [] } } as never)
    expect((await computeStats([first], [ids.question])).subjective_max_score).toBe(0)
    await expect(computeStats([first, second, firstGrade, secondGrade], [ids.question])).rejects.toThrow(RangeError)
    expect(() => gradeExam([
      { question_id: 'a', question_type: 'single_choice', max_score: max, answer: { selected_option: 'A' }, correct_answer: 'A' },
      { question_id: 'b', question_type: 'single_choice', max_score: max, answer: { selected_option: 'A' }, correct_answer: 'A' },
    ])).toThrow(RangeError)
  })
})

describe('canonical special keys', () => {
  it('retains __proto__ from parsed JSON without prototype mutation or collision', () => {
    const value = JSON.parse('{"__proto__":{"polluted":true},"safe":1}') as Record<string, unknown>
    const serialized = canonicalJson(value)
    expect(JSON.parse(serialized)).toEqual(value)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

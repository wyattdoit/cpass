import type { QuestionSummary } from '@/domain/content'
import type { AttemptSubmittedEvent } from '@/domain/events'
import { reviewSchedule, reviewWeek, sessionReviews } from '@/domain/spaced-review'
import { ids, projectFixtures, submitted } from './fixtures'

const question: QuestionSummary = {
  id: ids.question, version: 1, content_hash: 'a'.repeat(64), subject_id: 'accounting',
  chapter_id: submitted().payload.chapter_id, type: 'single_choice', max_score: 10,
}

function attempt(day: number, correct = true, id: string = ids.question, hour = 8) {
  return submitted({
    aggregate_id: id, event_id: crypto.randomUUID(), client_at: new Date(Date.UTC(2026, 11, day, hour)).toISOString(),
    payload: { correct, score: correct ? 10 : 0 },
  })
}

async function next(...events: AttemptSubmittedEvent[]) {
  const projection = await projectFixtures(events.toReversed())
  return reviewSchedule([question], projection)[0]
}

describe('间隔复习', () => {
  it('首次满分从 7 天开始，跨北京时间午夜和跨年按自然日计算', async () => {
    expect(await next(attempt(25, true, ids.question, 15))).toMatchObject({ interval: 7, due: '2027-01-01' })
    expect(await next(attempt(25, true, ids.question, 16))).toMatchObject({ interval: 7, due: '2027-01-02' })
  })

  it('失分重置为明天，改对从 3 天开始，按期满分进入 7、15、30 天', async () => {
    const history = [attempt(1, false)]
    expect(await next(...history)).toMatchObject({ interval: 1, due: '2026-12-02' })
    for (const [day, interval] of [[2, 3], [5, 7], [12, 15], [27, 30], [57, 30]] as const) {
      history.push(attempt(day))
      expect(await next(...history)).toMatchObject({ interval, completed: new Date(Date.UTC(2026, 11, day)).toISOString().slice(0, 10) })
    }
    expect(await next(...history, attempt(58, false))).toMatchObject({ interval: 1 })
  })

  it('当天改对可以开始巩固，重复满分或提前作答不跳级、不推迟', async () => {
    expect(await next(attempt(1, false), attempt(1, true, ids.question, 9), attempt(1, true, ids.question, 10), attempt(2)))
      .toMatchObject({ interval: 3, due: '2026-12-04' })
    expect(await next(attempt(1), attempt(8), attempt(8, true, ids.question, 10)))
      .toMatchObject({ interval: 15, completed: '2026-12-08', due: '2026-12-23' })
  })

  it('逾期先排，过滤旧题、撤题和未交卷考试，未来七天从明天开始', async () => {
    const another = { ...question, id: ids.device }
    const stale = attempt(2)
    stale.payload.content_hash = 'b'.repeat(64)
    const exam = attempt(3)
    exam.payload.mode = 'exam'
    exam.payload.session_id = ids.session
    const projection = await projectFixtures([attempt(1), attempt(3, false, another.id), stale, exam, attempt(1, false, ids.user)])
    const schedule = reviewSchedule([question, another], projection)
    expect(schedule.map(item => item.id)).toEqual([another.id, question.id])
    expect(reviewWeek(schedule, '2026-12-01').map(day => day.count)).toEqual([0, 0, 1, 0, 0, 0, 1])
  })

  it('最新主观题待自评时暂停排期，部分得分排明天，满分按首次答对处理', async () => {
    const item = { ...question, type: 'subjective' as const }
    const subjective = (day: number) => submitted({
      client_at: attempt(day).client_at, event_id: crypto.randomUUID(),
      payload: { question_type: 'subjective', answer: { text: '答案' }, correct: null, score: 0 },
    })
    const first = subjective(1)
    const grade = (score: number) => ({
      ...first, event_id: crypto.randomUUID(), event_type: 'attempt.self_graded' as const,
      payload: { attempt_id: first.event_id, self_score: score, max_score: 10, rubric_results: [] },
    })
    expect(reviewSchedule([item], await projectFixtures([first, grade(4), subjective(2)]))).toEqual([])
    expect(reviewSchedule([item], await projectFixtures([first, grade(4)]))[0]?.interval).toBe(1)
    expect(reviewSchedule([item], await projectFixtures([first, grade(10)]))[0]?.interval).toBe(7)
  })

  it('历史复盘只显示当时的排期，不被后续答错覆盖', async () => {
    const first = attempt(1)
    const projection = await projectFixtures([first, attempt(8, false)])
    expect(sessionReviews([question], projection, [first.event_id])).toMatchObject([{ interval: 7, due: '2026-12-08' }])
    expect(reviewSchedule([question], projection)[0]?.interval).toBe(1)
  })
})

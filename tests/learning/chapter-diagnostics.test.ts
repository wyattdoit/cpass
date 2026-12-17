import type { QuestionType, QuestionVersionRecord } from '@/domain/content.ts'
import type { AttemptAnswer, AttemptSubmittedEvent } from '@/domain/events.ts'
import { chapterDiagnostics, rankWeakChapters, trainingFeedback, trainingPool } from '@/features/practice/chapter-diagnostics.ts'
import { projectFixtures, submitted } from '../domain/fixtures.ts'
import { testBank } from './page-test-utils.ts'

const chapterId = testBank.chapters[0]!.id
function record(type: QuestionType = 'single_choice', chapter = chapterId): QuestionVersionRecord {
  const template = testBank.questions.find(({ question }) => question.type === type)!
  return { ...template, question: { ...template.question, id: crypto.randomUUID(), chapter_id: chapter, subject_id: 'accounting' } }
}

function attempt({ question, content_hash }: QuestionVersionRecord, order: number, answer?: AttemptAnswer) {
  const objective = question.type !== 'subjective'
  const correct = objective && !answer
  const saved = answer ?? (question.type === 'single_choice' ? { selected_option: question.answer } : { text: '解答' })
  return submitted({
    aggregate_id: question.id, event_id: crypto.randomUUID(), client_at: new Date(Date.UTC(2026, 10, 1, 0, 0, order)).toISOString(),
    payload: {
      question_version: question.version, content_hash, chapter_id: question.chapter_id, question_type: question.type,
      max_score: question.max_score, answer: saved, correct: objective ? correct : null, score: correct ? question.max_score : 0,
    },
  })
}

function grade(event: AttemptSubmittedEvent, score: number) {
  return {
    ...event, event_type: 'attempt.self_graded' as const, event_id: crypto.randomUUID(),
    payload: { attempt_id: event.event_id, max_score: event.payload.max_score, self_score: score, rubric_results: [] },
  }
}
const wrong = { selected_option: 'wrong' }

describe('章节诊断', () => {
  it('按最新版本的最后一次有效作答计分，忽略无效考试、旧版题和未评分题', async () => {
    const fixed = record(), partial = record('subjective'), pending = record('subjective'), stale = record(), exam = record()
    const subjective = attempt(partial, 3)
    const old = attempt(stale, 4, wrong)
    old.payload.content_hash = 'f'.repeat(64)
    const invalid = attempt(exam, 5, wrong)
    invalid.payload.mode = 'exam'
    invalid.payload.session_id = crypto.randomUUID()
    const ungraded = attempt(pending, 6)
    const projection = await projectFixtures([attempt(fixed, 2), attempt(fixed, 1, wrong), subjective, grade(subjective, partial.question.max_score - 1), old, invalid, ungraded, attempt(pending, 7)])
    const report = chapterDiagnostics([fixed, partial, pending, stale, exam], projection).get(chapterId)!
    expect(report).toMatchObject({ graded: 2, mastered: 1, pending: 1, lost: 1, weakest: 'subjective', trend: null })
    expect(report.types.subjective).toMatchObject({ graded: 1, lost: 1 })
    expect(report.wrong.size).toBe(1)
    expect(rankWeakChapters(new Map([[chapterId, report]]))).toEqual([])
  })

  it('区分漏选、多选和错选，每题只记一次', async () => {
    const items = Array.from({ length: 3 }, () => record('multiple_choice'))
    const question = items[0]!.question
    if (question.type !== 'multiple_choice') throw new Error('缺少多选题')
    const answers = [question.answer.slice(1), [...question.answer, 'other'], ['other']]
    const events = items.map((item, i) => attempt(item, i, { selected_options: answers[i]! }))
    const projection = await projectFixtures([...events, attempt(items[0]!, 4, { selected_options: answers[0]! })])
    const report = chapterDiagnostics(items, projection).get(chapterId)!
    expect(report.mistakes).toEqual({ missing: 1, extra: 1, mixed: 1 })
    expect(report.repeated.size).toBe(1)
    expect(report.graded).toBe(3)
    expect(report.lost).toBe(3 * question.max_score)
  })

  it('补弱只选同题型，连续错题优先，排除草稿、已掌握和重复题', async () => {
    const fresh = record(), draft = record(), repeated = record(), missed = record(), fixed = record(), other = record('subjective')
    const items = [draft, fresh, missed, repeated, fixed, other, fresh]
    const projection = await projectFixtures([attempt(repeated, 1, wrong), attempt(repeated, 2, wrong), attempt(missed, 3, wrong), attempt(fixed, 4, wrong), attempt(fixed, 5)])
    const report = chapterDiagnostics(items, projection).get(chapterId)!
    const practiced = new Set([...Object.keys(projection.questions), draft.question.id])
    expect(trainingPool(items, report, 'single_choice', practiced)).toEqual([repeated, missed, fresh])
    expect(trainingPool(items, report, 'subjective', practiced)).toEqual([other])
  })

  it('按掌握率排名，过滤样本不足及全对章节，按作答时间比较两组满分率', async () => {
    const groups = [1, 2, 3, 4].map(() => {
      const id = crypto.randomUUID()
      return Array.from({ length: 5 }, () => record('single_choice', id))
    })
    const attempts = groups.flatMap((group, index) => group.slice(0, index === 2 ? 4 : 5).map((item, i) => attempt(item, i, i < [1, 3, 4, 0][index]! ? wrong : undefined)))
    const reports = chapterDiagnostics(groups.flat(), await projectFixtures(attempts))
    expect(rankWeakChapters(reports)).toEqual([groups[1]![0]!.question.chapter_id, groups[0]![0]!.question.chapter_id])
    const item = record()
    const history = Array.from({ length: 21 }, (_, i) => attempt(item, i, i > 0 && i <= 10 ? wrong : undefined))
    const projection = await projectFixtures(history.reverse())
    expect(chapterDiagnostics([item], projection).get(chapterId)).toMatchObject({ graded: 1, mastered: 1, trend: { previous: 0, recent: 1 } })
  })

  it('复盘只对比本次每题之前的作答，不受后续重做影响', async () => {
    const fixed = record(), missed = record(), fresh = record(), pending = record('subjective')
    const current = [attempt(fixed, 2), attempt(missed, 2, wrong), attempt(fresh, 2, wrong), attempt(pending, 2)]
    const projection = await projectFixtures([attempt(fixed, 1, wrong), attempt(missed, 1, wrong), ...current, attempt(fixed, 3, wrong), attempt(missed, 3)])
    expect(trainingFeedback(current.map(event => event.event_id), projection)).toEqual({ corrected: 1, stillWrong: 1, first: 2 })
  })
})

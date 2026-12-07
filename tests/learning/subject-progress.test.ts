import { buildSubjectProgress } from '@/features/home/subject-progress.ts'
import type { QuestionSummary, SubjectId } from '@/domain/content.ts'
import { projectFixtures, submitted } from '../domain/fixtures.ts'
import { emptyProjection, testManifest } from './page-test-utils.ts'

function questionsFor(subjectId: SubjectId): QuestionSummary[] {
  return testManifest.questions.filter((question) => question.subject_id === subjectId)
}

function attempt(eventId: string, question: QuestionSummary, correct: boolean | null) {
  return submitted({
    event_id: eventId,
    aggregate_id: question.id,
    payload: {
      subject_id: question.subject_id,
      chapter_id: question.chapter_id,
      question_type: correct === null ? 'subjective' : 'single_choice',
      max_score: question.max_score,
      answer: correct === null ? { text: '主观题作答' } : { selected_option: 'A' },
      correct,
      score: correct === true ? question.max_score : 0,
    },
  })
}

describe('首页科目进度', () => {
  it('按当前题库计算覆盖率、客观题正确率和未掌握数', async () => {
    const accounting = questionsFor('accounting')
    const [first, second, third] = accounting
    const other = questionsFor('taxation')[0]
    const withdrawn = { ...first!, id: '10000000-0000-4000-8000-000000000099' }
    const projection = await projectFixtures([
      attempt('10000000-0000-4000-8000-000000000101', first!, true),
      attempt('10000000-0000-4000-8000-000000000102', first!, true),
      attempt('10000000-0000-4000-8000-000000000103', second!, false),
      attempt('10000000-0000-4000-8000-000000000104', third!, null),
      attempt('10000000-0000-4000-8000-000000000105', other!, true),
      attempt('10000000-0000-4000-8000-000000000106', withdrawn, true),
    ])

    expect(buildSubjectProgress(testManifest, projection, ['accounting'])).toEqual([{
      subjectId: 'accounting',
      covered: 3,
      total: accounting.length,
      coverage: 3 / accounting.length,
      objectiveCorrect: 2,
      objectiveAttempts: 3,
      objectiveCorrectRate: 2 / 3,
      unmastered: 2,
    }])
  })

  it('空进度不伪造正确率，并按题库顺序返回所选科目', () => {
    const selected: SubjectId[] = ['taxation', 'accounting']
    const result = buildSubjectProgress(testManifest, emptyProjection, selected)

    expect(result.map((item) => item.subjectId)).toEqual(
      testManifest.subjects.filter((subject) => selected.includes(subject.id)).map((subject) => subject.id),
    )
    expect(result[0]).toMatchObject({
      covered: 0,
      coverage: 0,
      objectiveCorrect: 0,
      objectiveAttempts: 0,
      objectiveCorrectRate: null,
      unmastered: 0,
    })
  })
})

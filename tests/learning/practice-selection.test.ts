import { parseBank } from '@/data/questions/release.ts'
import type { QuestionType, QuestionVersionRecord } from '@/domain/content.ts'
import { QUESTION_TYPES } from '@/domain/primitives.ts'
import { filterPracticeQuestions, pickPracticeQuestions } from '@/features/practice/practice-selection.ts'
import { contentBank } from './content-fixtures.ts'

const bank = parseBank(contentBank)

function recordOfType(type: QuestionType): QuestionVersionRecord {
  const record = bank.questions.find(({ question }) => question.type === type)
  if (!record) throw new Error(`missing ${type} fixture`)
  return record
}

const [firstChapter, secondChapter] = bank.chapters.filter((chapter) => chapter.subject_id === 'accounting')
if (!firstChapter || !secondChapter) throw new Error('missing chapter fixtures')

function practiceRecord(type: QuestionType, chapterId: string, sourceLabel: string): QuestionVersionRecord {
  const record = recordOfType(type)
  return {
    ...record,
    question: { ...record.question, subject_id: 'accounting', chapter_id: chapterId, source: { ...record.question.source, label: sourceLabel } },
  }
}

const records = [
  practiceRecord('single_choice', firstChapter.id, '东奥'),
  practiceRecord('multiple_choice', firstChapter.id, '斯尔'),
  practiceRecord('subjective', firstChapter.id, '斯尔'),
  practiceRecord('single_choice', secondChapter.id, '斯尔'),
]

describe('章节练习选题', () => {
  it('按科目、章节、任一来源和所选题型筛选', () => {
    const selected = filterPracticeQuestions(records, {
      subjectId: 'accounting',
      chapterId: firstChapter.id,
      sources: ['斯尔'],
      types: ['single_choice', 'multiple_choice'],
    })

    expect(selected.map(({ question }) => question.type)).toEqual(['multiple_choice'])
  })

  it('全部章节、全部来源和全部题型不会额外排除题目', () => {
    const selected = filterPracticeQuestions(records, {
      subjectId: 'accounting',
      chapterId: 'all',
      sources: [],
      types: QUESTION_TYPES,
    })

    expect(selected).toHaveLength(4)
  })

  it('使用随机顺序抽取指定数量且不修改原数组', () => {
    const original = [...records]
    const selected = pickPracticeQuestions(records, 2, new Set(), 'random-selection', (items) => [...items].reverse())

    expect(selected.map(({ question }) => question.type)).toEqual(['single_choice', 'subjective'])
    expect(records).toEqual(original)
  })

  it('可用题目不足时只返回实际题数', () => {
    expect(pickPracticeQuestions(records, 20, new Set(), 'sequential')).toHaveLength(4)
  })

  it('先抽足新题，再补已做题，随机时保留组间顺序', () => {
    const practiced = new Set([recordOfType('single_choice').question.id])
    expect(pickPracticeQuestions(records, 1, practiced, 'sequential').map(({ question }) => question.type))
      .toEqual(['multiple_choice'])
    expect(pickPracticeQuestions(records, 3, practiced, 'random-selection', (items) => [...items].reverse()))
      .toEqual([records[2], records[1], records[3]])
  })
})

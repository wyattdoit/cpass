import type { QuestionType, QuestionVersionRecord, SubjectId } from '@/domain/content.ts'
import { shuffled } from '@/features/learning/question-utils.ts'

export interface PracticeFilters {
  subjectId: SubjectId
  chapterId: string
  sources: readonly string[]
  types: readonly QuestionType[]
}

export function filterPracticeQuestions(records: readonly QuestionVersionRecord[], filters: PracticeFilters) {
  return records.filter(({ question }) => (
    question.subject_id === filters.subjectId
    && (filters.chapterId === 'all' || question.chapter_id === filters.chapterId)
    && (filters.sources.length === 0 || filters.sources.includes(question.source.label))
    && filters.types.includes(question.type)
  ))
}

export function pickPracticeQuestions(
  records: readonly QuestionVersionRecord[],
  count: number,
  practiced: ReadonlySet<string>,
  order: 'sequential' | 'random-selection' | 'random-order',
  shuffle: typeof shuffled = shuffled,
) {
  const newQuestions: QuestionVersionRecord[] = []
  const reviewQuestions: QuestionVersionRecord[] = []
  for (const record of records) {
    (practiced.has(record.question.id) ? reviewQuestions : newQuestions).push(record)
  }
  const newCount = Math.min(count, newQuestions.length)
  const reviewCount = count - newCount
  const take = (pool: QuestionVersionRecord[], limit: number) => {
    if (limit === 0) return []
    if (order === 'random-selection') return shuffle(pool).slice(0, limit)
    const selected = pool.slice(0, limit)
    return order === 'random-order' ? shuffle(selected) : selected
  }
  return [...take(newQuestions, newCount), ...take(reviewQuestions, reviewCount)]
}

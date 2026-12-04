import type { QuestionType, QuestionVersionRecord, SubjectId } from '@/domain/content.ts'
import { shuffled } from '@/features/learning/question-utils.ts'

export interface PracticeFilters {
  subjectId: SubjectId
  chapterId: string
  tags: readonly string[]
  types: readonly QuestionType[]
}

export function filterPracticeQuestions(records: readonly QuestionVersionRecord[], filters: PracticeFilters) {
  return records.filter(({ question }) => (
    question.subject_id === filters.subjectId
    && (filters.chapterId === 'all' || question.chapter_id === filters.chapterId)
    && (filters.tags.length === 0 || question.tags.some((tag) => filters.tags.includes(tag)))
    && filters.types.includes(question.type)
  ))
}

export function pickRandomQuestions(
  records: readonly QuestionVersionRecord[],
  count: number,
  shuffle: (items: readonly QuestionVersionRecord[]) => QuestionVersionRecord[] = shuffled,
) {
  return shuffle(records).slice(0, count)
}

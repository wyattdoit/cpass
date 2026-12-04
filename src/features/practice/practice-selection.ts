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

export function pickRandomQuestions(
  records: readonly QuestionVersionRecord[],
  count: number,
  shuffle: (items: readonly QuestionVersionRecord[]) => QuestionVersionRecord[] = shuffled,
) {
  return shuffle(records).slice(0, count)
}

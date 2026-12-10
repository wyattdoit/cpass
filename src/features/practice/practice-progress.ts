import type { Question } from '@/domain/content.ts'
import type { Projection } from '@/domain/projection.ts'
import { isAnswered } from '@/features/learning/question-utils.ts'

export function practicedQuestionIds(projection: Projection | null): Set<string> {
  const ids = new Set(Object.keys(projection?.questions ?? {}))
  for (const session of Object.values(projection?.sessions ?? {})) {
    if (session.status !== 'active' || session.checkpoint?.mode !== 'practice') continue
    for (const question of session.checkpoint.questions) {
      if (isAnswered(question.draft)) ids.add(question.question_id)
    }
  }
  return ids
}

export function chapterProgress(questions: readonly Pick<Question, 'chapter_id' | 'id'>[], practiced: ReadonlySet<string>) {
  const chapters = new Map<string, { completed: number; total: number }>()
  for (const question of questions) {
    const progress = chapters.get(question.chapter_id) ?? { completed: 0, total: 0 }
    progress.total += 1
    if (practiced.has(question.id)) progress.completed += 1
    chapters.set(question.chapter_id, progress)
  }
  return chapters
}

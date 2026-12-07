import type { Manifest, QuestionSummary, SubjectId } from '@/domain/content.ts'
import type { Projection } from '@/domain/projection.ts'

export interface SubjectProgress {
  subjectId: SubjectId
  covered: number
  total: number
  coverage: number
  objectiveCorrect: number
  objectiveAttempts: number
  objectiveCorrectRate: number | null
  unmastered: number
}

export function buildSubjectProgress(
  manifest: Manifest,
  projection: Projection,
  subjectIds: readonly SubjectId[],
): SubjectProgress[] {
  const selected = new Set(subjectIds)
  const questionsBySubject = new Map<SubjectId, QuestionSummary[]>()
  const questionsById = new Map<string, QuestionSummary>()

  for (const question of manifest.questions) {
    if (!selected.has(question.subject_id)) continue
    const questions = questionsBySubject.get(question.subject_id) ?? []
    questions.push(question)
    questionsBySubject.set(question.subject_id, questions)
    questionsById.set(question.id, question)
  }

  const coveredBySubject = new Map<SubjectId, Set<string>>()
  const objectiveAttempts = new Map<SubjectId, number>()
  const objectiveCorrect = new Map<SubjectId, number>()

  for (const attempt of projection.effectiveAttempts) {
    const question = questionsById.get(attempt.aggregate_id)
    if (!question) continue
    const covered = coveredBySubject.get(question.subject_id) ?? new Set<string>()
    covered.add(question.id)
    coveredBySubject.set(question.subject_id, covered)
    if (attempt.payload.question_type === 'subjective') continue
    objectiveAttempts.set(question.subject_id, (objectiveAttempts.get(question.subject_id) ?? 0) + 1)
    if (attempt.payload.correct === true) {
      objectiveCorrect.set(question.subject_id, (objectiveCorrect.get(question.subject_id) ?? 0) + 1)
    }
  }

  return manifest.subjects.filter((subject) => selected.has(subject.id)).map((subject) => {
    const questions = questionsBySubject.get(subject.id) ?? []
    const covered = coveredBySubject.get(subject.id)?.size ?? 0
    const attempts = objectiveAttempts.get(subject.id) ?? 0
    const correct = objectiveCorrect.get(subject.id) ?? 0
    return {
      subjectId: subject.id,
      covered,
      total: questions.length,
      coverage: questions.length === 0 ? 0 : covered / questions.length,
      objectiveCorrect: correct,
      objectiveAttempts: attempts,
      objectiveCorrectRate: attempts === 0 ? null : correct / attempts,
      unmastered: questions.filter((question) => projection.questions[question.id]?.mastery === 'unmastered').length,
    }
  })
}

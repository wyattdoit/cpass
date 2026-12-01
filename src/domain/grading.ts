import type { QuestionType } from './content'
import { safeSum } from './primitives'

import type { AttemptAnswer } from './events'

export interface GradeResult {
  correct: boolean | null
  score: number
}

export interface AttemptToGrade {
  question_type: QuestionType
  max_score: number
  answer: AttemptAnswer
}

export function gradeAttempt(attempt: AttemptToGrade, key: { answer: string | readonly string[] }): GradeResult {
  if (attempt.question_type === 'subjective') return { correct: null, score: 0 }
  if (attempt.question_type === 'single_choice') {
    const correct = 'selected_option' in attempt.answer && typeof key.answer === 'string' && attempt.answer.selected_option === key.answer
    return { correct, score: correct ? attempt.max_score : 0 }
  }
  if (!('selected_options' in attempt.answer) || !Array.isArray(key.answer)) return { correct: false, score: 0 }
  const actual = new Set(attempt.answer.selected_options)
  const expected = new Set(key.answer)
  const correct = actual.size === attempt.answer.selected_options.length && actual.size === expected.size && [...actual].every((item) => expected.has(item))
  return { correct, score: correct ? attempt.max_score : 0 }
}

export function gradeSelfAssessment(maxScore: number, score: number, rubricResults: readonly { rubric_id?: string; score: number }[]): { score: number; ratio: number } {
  if (!Number.isSafeInteger(maxScore) || maxScore <= 0 || !Number.isSafeInteger(score) || score < 0 || score > maxScore) throw new RangeError('Invalid self assessment')
  const total = safeSum(rubricResults.map((item) => item.score))
  if (rubricResults.some((item) => !Number.isSafeInteger(item.score) || item.score < 0) || total > maxScore) throw new RangeError('Invalid rubric results')
  return { score, ratio: score / maxScore }
}

export interface ExamGradeItem {
  question_id: string
  question_type: QuestionType
  max_score: number
  answer: AttemptAnswer | null
  correct_answer?: string | readonly string[]
}

export interface ExamGrade {
  score: number
  max_score: number
  answered: number
  unanswered: string[]
  pending_self_grading: number
}

export function gradeExam(items: readonly ExamGradeItem[]): ExamGrade {
  let score = 0
  let answered = 0
  let pending = 0
  const unanswered: string[] = []
  for (const item of items) {
    const blank = item.answer === null || ('text' in item.answer && item.answer.text.trim().length === 0) || ('selected_options' in item.answer && item.answer.selected_options.length === 0)
    if (blank) {
      unanswered.push(item.question_id)
      continue
    }
    answered += 1
    if (item.question_type === 'subjective') {
      pending += 1
    } else {
      score = safeSum([score, gradeAttempt({ question_type: item.question_type, max_score: item.max_score, answer: item.answer as AttemptAnswer }, { answer: item.correct_answer ?? (item.question_type === 'single_choice' ? '' : []) }).score])
    }
  }
  return { score, max_score: safeSum(items.map((item) => item.max_score)), answered, unanswered, pending_self_grading: pending }
}

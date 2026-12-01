import type { Plan } from './events'
import type { Projection } from './projection'

export interface PlannerInput {
  plan: Plan
  currentQuestionIds: readonly string[]
  attemptedQuestionIds: readonly string[]
  unmasteredQuestionIds: readonly string[]
  projection: Projection
  today: string
}

export interface PlannedExam {
  exam_id: string
  status: 'today' | 'overdue'
}

export interface DayPlan {
  date: string
  new_question_ids: string[]
  review_question_ids: string[]
  exams: PlannedExam[]
}

export function planDay(input: PlannerInput): DayPlan {
  const attempted = new Set(input.attemptedQuestionIds)
  const current = new Set(input.currentQuestionIds)
  const newQuestions = input.currentQuestionIds.filter((id) => !attempted.has(id)).slice(0, input.plan.daily_new_questions)
  const allocated = new Set(newQuestions)
  const reviews = [...new Set(input.unmasteredQuestionIds)]
    .filter((id) => current.has(id) && !allocated.has(id))
    .slice(0, input.plan.daily_review_questions)
  const completed = new Set(Object.values(input.projection.sessions).flatMap((session) => session.status === 'finalized' && session.final?.mode === 'exam' && session.final.exam_id !== null ? [session.final.exam_id] : []))
  const exams = input.plan.exam_schedule
    .filter((item) => item.scheduled_date <= input.today && !completed.has(item.exam_id))
    .map((item) => ({ exam_id: item.exam_id, status: item.scheduled_date < input.today ? 'overdue' as const : 'today' as const }))
  return { date: input.today, new_question_ids: newQuestions, review_question_ids: reviews, exams }
}

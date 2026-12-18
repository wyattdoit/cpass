import type { Plan } from './events'
import type { ReviewItem } from './spaced-review'
import type { Projection } from './projection'

export interface PlannerInput {
  plan: Plan
  currentQuestionIds: readonly string[]
  attemptedQuestionIds: readonly string[]
  schedule: readonly ReviewItem[]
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
  const scheduled = input.schedule.filter(item => current.has(item.id))
  const reviewed = scheduled.filter(item => item.completed === input.today).length
  const remaining = Math.max(0, input.plan.daily_review_questions - reviewed)
  const reviews = scheduled
    .filter(item => item.due <= input.today && attempted.has(item.id))
    .slice(0, remaining)
    .map(item => item.id)
  const completed = new Set(Object.values(input.projection.sessions).flatMap((session) => session.status === 'finalized' && session.final?.mode === 'exam' && session.final.exam_id !== null ? [session.final.exam_id] : []))
  const exams = input.plan.exam_schedule
    .filter((item) => item.scheduled_date <= input.today && !completed.has(item.exam_id))
    .map((item) => ({ exam_id: item.exam_id, status: item.scheduled_date < input.today ? 'overdue' as const : 'today' as const }))
  return { date: input.today, new_question_ids: newQuestions, review_question_ids: reviews, exams }
}

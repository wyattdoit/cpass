import type { StudyEvent } from './events'
import { projectEvents } from './projection'

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })

export function shanghaiDate(timestamp: string): string {
  return dayFormatter.format(new Date(timestamp))
}

function addDays(date: string, amount: number): string {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10)
}

export interface StudyStats {
  attempt_count: number
  distinct_question_count: number
  current_covered_question_ids: string[]
  current_coverage: number
  historical_question_ids: string[]
  withdrawn_question_ids: string[]
  objective_correct: number
  objective_attempts: number
  objective_correct_rate: number | null
  subjective_self_score: number
  subjective_max_score: number
  subjective_score_rate: number | null
  pending_self_grading_attempts: number
  mastered_question_ids: string[]
  unmastered_question_ids: string[]
  duration_ms: number
  study_days: string[]
}

export function computeStats(events: readonly StudyEvent[], currentQuestionIds: readonly string[]): StudyStats {
  const projection = projectEvents(events)
  const attempts = projection.effectiveAttempts
  const current = new Set(currentQuestionIds)
  const historical = new Set(attempts.map((attempt) => attempt.aggregate_id))
  const currentCovered = currentQuestionIds.filter((id) => historical.has(id))
  const objective = attempts.filter((attempt) => attempt.payload.question_type !== 'subjective')
  const objectiveCorrect = objective.filter((attempt) => attempt.payload.correct === true).length
  const gradedSubjective = attempts.filter((attempt) => attempt.payload.question_type === 'subjective' && projection.latestSelfGrades[attempt.event_id])
  const selfScore = gradedSubjective.reduce((sum, attempt) => sum + (projection.latestSelfGrades[attempt.event_id]?.payload.self_score ?? 0), 0)
  const selfMax = gradedSubjective.reduce((sum, attempt) => sum + attempt.payload.max_score, 0)
  const pending = attempts.filter((attempt) => attempt.payload.question_type === 'subjective' && !projection.latestSelfGrades[attempt.event_id]).length
  const duration = attempts.reduce((sum, attempt) => sum + Math.min(attempt.payload.duration_ms, attempt.payload.question_type === 'subjective' ? 60 * 60_000 : 15 * 60_000), 0)
  const studyDays = [...new Set(attempts.map((attempt) => shanghaiDate(attempt.client_at)))].sort()
  const mastered = currentQuestionIds.filter((id) => projection.questions[id]?.mastery === 'mastered')
  const unmastered = currentQuestionIds.filter((id) => projection.questions[id]?.mastery === 'unmastered')
  return {
    attempt_count: attempts.length,
    distinct_question_count: historical.size,
    current_covered_question_ids: currentCovered,
    current_coverage: currentQuestionIds.length === 0 ? 0 : currentCovered.length / currentQuestionIds.length,
    historical_question_ids: [...historical].sort(),
    withdrawn_question_ids: [...historical].filter((id) => !current.has(id)).sort(),
    objective_correct: objectiveCorrect,
    objective_attempts: objective.length,
    objective_correct_rate: objective.length === 0 ? null : objectiveCorrect / objective.length,
    subjective_self_score: selfScore,
    subjective_max_score: selfMax,
    subjective_score_rate: selfMax === 0 ? null : selfScore / selfMax,
    pending_self_grading_attempts: pending,
    mastered_question_ids: mastered,
    unmastered_question_ids: unmastered,
    duration_ms: duration,
    study_days: studyDays,
  }
}

export function studyStreak(events: readonly StudyEvent[], throughDate: string): number {
  const days = new Set(computeStats(events, []).study_days)
  let streak = 0
  let cursor = throughDate
  while (days.has(cursor)) {
    streak += 1
    cursor = addDays(cursor, -1)
  }
  return streak
}

export interface DailyTrend {
  date: string
  attempts: number
  objective_correct: number
  duration_ms: number
}

export function weeklyTrend(events: readonly StudyEvent[], throughDate: string): DailyTrend[] {
  const attempts = projectEvents(events).effectiveAttempts
  return Array.from({ length: 7 }, (_, index) => addDays(throughDate, index - 6)).map((date) => {
    const daily = attempts.filter((attempt) => shanghaiDate(attempt.client_at) === date)
    return {
      date,
      attempts: daily.length,
      objective_correct: daily.filter((attempt) => attempt.payload.correct === true).length,
      duration_ms: daily.reduce((sum, attempt) => sum + Math.min(attempt.payload.duration_ms, attempt.payload.question_type === 'subjective' ? 3_600_000 : 900_000), 0),
    }
  })
}

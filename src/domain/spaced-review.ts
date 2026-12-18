import type { QuestionSummary, SubjectId } from './content'
import type { AttemptSubmittedEvent } from './events'
import type { Projection } from './projection'
import { addDays, shanghaiDate } from './stats'

const nextInterval = { 1: 3, 3: 7, 7: 15, 15: 30, 30: 30 } as const

export interface ReviewItem {
  id: string
  subject: SubjectId
  interval: keyof typeof nextInterval
  due: string
  completed: string | null
}

export function memoryStage(interval: ReviewItem['interval']) {
  if (interval === 1) return '易忘'
  return interval >= 15 ? '稳定掌握' : '巩固中'
}

function reschedule(question: QuestionSummary, previous: ReviewItem | undefined, date: string, full: boolean): ReviewItem {
  // An early success can correct a mistake, but cannot skip a scheduled review.
  if (full && previous && previous.interval !== 1 && previous.due > date) return previous
  const interval = !full ? 1 : previous ? nextInterval[previous.interval] : 7
  return {
    id: question.id,
    subject: question.subject_id,
    interval,
    due: addDays(date, interval),
    completed: previous && previous.due <= date ? date : previous?.completed ?? null,
  }
}

function fullScore(attempt: AttemptSubmittedEvent, projection: Projection) {
  if (attempt.payload.question_type !== 'subjective') return attempt.payload.correct
  const grade = projection.latestSelfGrades[attempt.event_id]
  return grade ? grade.payload.self_score === attempt.payload.max_score : null
}

function replay(questions: readonly QuestionSummary[], projection: Projection, selected?: ReadonlySet<string>) {
  const current = new Map(questions.map(question => [question.id, question]))
  const states = new Map<string, ReviewItem>()
  const pending = new Set<string>()
  const results: ReviewItem[] = []
  // effectiveAttempts is already in business order, including adopted exam attempts only.
  for (const attempt of projection.effectiveAttempts) {
    const { aggregate_id: id, payload } = attempt
    const question = current.get(id)
    if (!question || question.version !== payload.question_version || question.content_hash !== payload.content_hash) continue
    if (question.type !== payload.question_type || question.max_score !== payload.max_score) continue
    const full = fullScore(attempt, projection)
    if (full === null) {
      pending.add(id)
      continue
    }
    pending.delete(id)
    const item = reschedule(question, states.get(id), shanghaiDate(attempt.client_at), full)
    states.set(id, item)
    if (selected?.has(attempt.event_id)) results.push(item)
  }
  if (selected) return results
  for (const id of pending) states.delete(id)
  return [...states.values()]
}

function byPriority(a: ReviewItem, b: ReviewItem) {
  return a.due.localeCompare(b.due) || a.interval - b.interval || a.id.localeCompare(b.id)
}

export function reviewSchedule(questions: readonly QuestionSummary[], projection: Projection) {
  return replay(questions, projection).sort(byPriority)
}

export function sessionReviews(questions: readonly QuestionSummary[], projection: Projection, attemptIds: readonly string[]) {
  return replay(questions, projection, new Set(attemptIds)).sort(byPriority)
}

export function reviewWeek(schedule: readonly ReviewItem[], today: string) {
  const counts = new Map<string, number>()
  for (const item of schedule) counts.set(item.due, (counts.get(item.due) ?? 0) + 1)
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(today, index + 1)
    return { date, count: counts.get(date) ?? 0 }
  })
}

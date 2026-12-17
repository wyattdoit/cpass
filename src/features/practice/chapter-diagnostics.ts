import type { QuestionType, QuestionVersionRecord } from '@/domain/content.ts'
import type { AttemptSubmittedEvent } from '@/domain/events.ts'
import { QUESTION_TYPES } from '@/domain/primitives.ts'
import type { Projection } from '@/domain/projection.ts'

export const MIN_GRADED = 5

type ChoiceMistake = 'missing' | 'extra' | 'mixed'

function totals() {
  return { graded: 0, mastered: 0, lost: 0, possible: 0 }
}

export interface ChapterReport extends ReturnType<typeof totals> {
  pending: number
  wrong: Map<string, { lost: number; mistake: ChoiceMistake | null }>
  repeated: Set<string>
  types: Record<QuestionType, ReturnType<typeof totals>>
  weakest: QuestionType | null
  mistakes: Record<ChoiceMistake, number>
  trend: { previous: number; recent: number } | null
}

function emptyReport(): ChapterReport {
  return {
    ...totals(), pending: 0, wrong: new Map(), repeated: new Set(),
    types: { single_choice: totals(), multiple_choice: totals(), subjective: totals() },
    weakest: null, mistakes: { missing: 0, extra: 0, mixed: 0 }, trend: null,
  }
}

function pointsLost(attempt: AttemptSubmittedEvent, projection: Projection) {
  const { question_type, max_score, score } = attempt.payload
  const earned = question_type === 'subjective' ? projection.latestSelfGrades[attempt.event_id]?.payload.self_score : score
  return earned === undefined ? null : max_score - earned
}

function choiceMistake({ question }: QuestionVersionRecord, { answer }: AttemptSubmittedEvent['payload']): ChoiceMistake | null {
  if (question.type !== 'multiple_choice' || !('selected_options' in answer)) return null
  const missing = question.answer.some(id => !answer.selected_options.includes(id))
  const extra = answer.selected_options.some(id => !question.answer.includes(id))
  if (missing && extra) return 'mixed'
  if (missing) return 'missing'
  return extra ? 'extra' : null
}

interface LastAttempt {
  attempt: AttemptSubmittedEvent
  lost: number | null
  repeated: boolean
}

function addResult(report: ChapterReport, record: QuestionVersionRecord, { attempt, lost, repeated }: LastAttempt) {
  if (lost === null) {
    report.pending++
    return
  }
  const { question } = record
  for (const group of [report, report.types[question.type]]) {
    group.graded++
    group.possible += question.max_score
    group.lost += lost
    if (lost === 0) group.mastered++
  }
  if (!lost) return
  const mistake = choiceMistake(record, attempt.payload)
  report.wrong.set(question.id, { lost, mistake })
  if (repeated) report.repeated.add(question.id)
  if (mistake) report.mistakes[mistake]++
}

export function chapterDiagnostics(records: readonly QuestionVersionRecord[], projection: Projection | null) {
  const reports = new Map<string, ChapterReport>()
  const byId = new Map(records.map(record => [record.question.id, record]))
  for (const { question } of records) {
    if (!reports.has(question.chapter_id)) reports.set(question.chapter_id, emptyReport())
  }
  if (!projection) return reports

  // The projection already orders effective attempts by client time and event ID.
  const latest = new Map<string, LastAttempt>()
  const windows = new Map<string, number[]>()
  for (const attempt of projection.effectiveAttempts) {
    const record = byId.get(attempt.aggregate_id)
    if (!record || record.content_hash !== attempt.payload.content_hash || record.question.version !== attempt.payload.question_version) continue
    if (record.question.type !== attempt.payload.question_type || record.question.max_score !== attempt.payload.max_score) continue
    const { id, chapter_id } = record.question
    const lost = pointsLost(attempt, projection)
    const repeated = (latest.get(id)?.lost ?? 0) > 0 && (lost ?? 0) > 0
    latest.set(id, { attempt, lost, repeated })
    if (lost === null) continue
    const recent = windows.get(chapter_id) ?? []
    recent.push(lost === 0 ? 1 : 0)
    if (recent.length > 20) recent.shift()
    windows.set(chapter_id, recent)
  }
  for (const [id, result] of latest) {
    const record = byId.get(id)!
    addResult(reports.get(record.question.chapter_id)!, record, result)
  }
  for (const [id, report] of reports) {
    for (const type of QUESTION_TYPES) {
      const highest = report.weakest ? report.types[report.weakest].lost : 0
      if (report.types[type].lost > highest) report.weakest = type
    }
    const window = windows.get(id)
    if (window?.length === 20) {
      report.trend = { previous: window.slice(0, 10).filter(Boolean).length / 10, recent: window.slice(10).filter(Boolean).length / 10 }
    }
  }
  return reports
}

export function rankWeakChapters(reports: ReadonlyMap<string, ChapterReport>) {
  return [...reports]
    .filter(([, report]) => report.graded >= MIN_GRADED && report.lost > 0)
    .sort(([, a], [, b]) => a.mastered / a.graded - b.mastered / b.graded || b.lost - a.lost)
    .map(([id]) => id)
}

export function trainingPool(records: readonly QuestionVersionRecord[], report: ChapterReport, type: QuestionType, practiced: ReadonlySet<string>) {
  const repeated: QuestionVersionRecord[] = []
  const missed: QuestionVersionRecord[] = []
  const fresh: QuestionVersionRecord[] = []
  const seen = new Set<string>()
  for (const record of records) {
    const { question } = record
    if (question.type !== type || seen.has(question.id)) continue
    seen.add(question.id)
    if (report.repeated.has(question.id)) repeated.push(record)
    else if (report.wrong.has(question.id)) missed.push(record)
    else if (!practiced.has(question.id)) fresh.push(record)
  }
  return [...repeated, ...missed, ...fresh]
}

export function trainingFeedback(attemptIds: readonly string[], projection: Projection) {
  const feedback = { corrected: 0, stillWrong: 0, first: 0 }
  const current = new Set(attemptIds)
  // Walk backwards so later retries cannot change a historical session's feedback.
  const awaitingPrevious = new Map<string, AttemptSubmittedEvent>()
  for (let i = projection.effectiveAttempts.length - 1; i >= 0; i--) {
    const attempt = projection.effectiveAttempts[i]!
    const id = attempt.aggregate_id
    if (current.has(attempt.event_id)) {
      awaitingPrevious.set(id, attempt)
      continue
    }
    const retry = awaitingPrevious.get(id)
    if (!retry || retry.payload.content_hash !== attempt.payload.content_hash || retry.payload.question_version !== attempt.payload.question_version) continue
    awaitingPrevious.delete(id)
    const lost = pointsLost(retry, projection)
    if (!pointsLost(attempt, projection) || lost === null) continue
    if (lost === 0) feedback.corrected++
    else feedback.stillWrong++
  }
  feedback.first = awaitingPrevious.size
  return feedback
}

import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { cn } from '@/components/ui/cn.ts'
import { Loading } from '@/components/ui/Loading.tsx'
import type { SubjectId } from '@/domain/content.ts'
import type { AttemptSubmittedEvent } from '@/domain/events.ts'
import type { Projection } from '@/domain/projection.ts'
import { shanghaiDate } from '@/domain/stats.ts'
import { MonthTrend } from '@/features/calendar/month-trend.tsx'
import { useLearning } from '@/features/learning/learning-context.ts'
import { formatPercent, SUBJECT_LABELS, today } from '@/features/learning/question-utils.ts'

const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const monthFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long' })
const dateFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })

function monthWeeks(firstDay: Date) {
  const startOffset = (firstDay.getUTCDay() + 6) % 7
  const day = new Date(firstDay)
  day.setUTCDate(1 - startOffset)
  const weeks: (string | null)[][] = []

  do {
    weeks.push(Array.from({ length: 7 }, () => {
      const date = day.getUTCMonth() === firstDay.getUTCMonth() ? day.toISOString().slice(0, 10) : null
      day.setUTCDate(day.getUTCDate() + 1)
      return date
    }))
  } while (day.getUTCMonth() === firstDay.getUTCMonth())
  return weeks
}

function groupAttempts(attempts: readonly AttemptSubmittedEvent[]) {
  const dates = new Map<string, AttemptSubmittedEvent[]>()
  for (const attempt of attempts) {
    const date = shanghaiDate(attempt.client_at)
    const daily = dates.get(date) ?? []
    daily.push(attempt)
    dates.set(date, daily)
  }
  return dates
}

function DailySummary({ attempts, grades }: { attempts: readonly AttemptSubmittedEvent[]; grades: Projection['latestSelfGrades'] }) {
  const objective = attempts.filter(({ payload }) => payload.question_type !== 'subjective')
  const correct = objective.filter(({ payload }) => payload.correct).length
  const practice = attempts.filter(({ payload }) => payload.mode === 'practice').length
  const pending = attempts.filter(({ event_id, payload }) => payload.question_type === 'subjective' && !grades[event_id]).length
  const bySubject = new Map<SubjectId, number>()
  for (const { payload } of attempts) {
    const subject = payload.subject_id
    bySubject.set(subject, (bySubject.get(subject) ?? 0) + 1)
  }

  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="glass-stat rounded-xl p-3">
          <dt className="text-sm text-slate-600">有效作答</dt>
          <dd className="mt-1 text-xl font-semibold text-violet-950">{attempts.length} 次</dd>
          <dd className="mt-1 text-sm text-slate-600">练习 {practice} · 考试 {attempts.length - practice}</dd>
        </div>
        <div className="glass-stat rounded-xl p-3">
          <dt className="text-sm text-slate-600">客观题正确率</dt>
          <dd className="mt-1 text-xl font-semibold text-violet-950">{formatPercent(objective.length ? correct / objective.length : null)}</dd>
          {objective.length > 0 && <dd className="mt-1 text-sm text-slate-600">答对 {correct} / {objective.length} 次</dd>}
        </div>
        <div className="glass-stat rounded-xl p-3">
          <dt className="text-sm text-slate-600">待自评</dt>
          <dd className="mt-1 text-xl font-semibold text-violet-950">{pending} 次</dd>
        </div>
      </dl>
      <h3 className="mt-4 text-base font-semibold text-violet-950">分科作答</h3>
      <ul className="mt-2 flex flex-wrap gap-2 text-sm text-slate-700">
        {[...bySubject].map(([subject, count]) => (
          <li key={subject} className="rounded-lg bg-violet-50 px-3 py-2">{SUBJECT_LABELS[subject]} {count} 次</li>
        ))}
      </ul>
    </>
  )
}

export function LearningCalendarPage() {
  const { projection, dataLoading, error } = useLearning()
  const currentDate = today()
  const [selectedDate, setSelectedDate] = useState(currentDate)
  const month = selectedDate.slice(0, 7)
  const firstDay = new Date(`${month}-01T00:00:00Z`)
  const monthLabel = monthFormatter.format(firstDay)
  const weeks = monthWeeks(firstDay)
  const dates = useMemo(() => groupAttempts(projection?.effectiveAttempts ?? []), [projection?.effectiveAttempts])
  const selectedAttempts = dates.get(selectedDate) ?? []
  const canReadRecords = projection !== null || (!dataLoading && !error)
  const trendDays = weeks.flat()
    .filter((date) => date !== null)
    .filter((date) => date <= currentDate)
    .map((date) => ({ date, count: dates.get(date)?.length ?? 0 }))

  function changeMonth(offset: number) {
    const next = new Date(firstDay)
    next.setUTCMonth(next.getUTCMonth() + offset)
    const nextDate = next.toISOString().slice(0, 10)
    setSelectedDate(currentDate.startsWith(nextDate.slice(0, 7)) ? currentDate : nextDate)
  }

  function renderDay(date: string | null, column: number) {
    if (!date) return <td key={column} />
    const count = dates.get(date)?.length ?? 0
    const isToday = date === currentDate
    const isSelected = date === selectedDate
    return (
      <td key={column} className="p-0.5">
        <button
          type="button"
          aria-label={canReadRecords ? `${date}，${count} 次作答` : date}
          aria-current={isToday ? 'date' : undefined}
          aria-pressed={isSelected}
          onClick={() => setSelectedDate(date)}
          className={cn(
            'flex min-h-12 w-full flex-col items-center justify-center rounded-lg border px-0.5 py-1 tabular-nums outline-violet-700 focus-visible:outline-2 focus-visible:-outline-offset-2 sm:min-h-16',
            isSelected ? 'border-violet-700 bg-violet-700 text-white' : 'border-transparent text-slate-800 hover:bg-violet-100',
            !isSelected && count > 0 && 'bg-violet-50',
          )}
        >
          <time dateTime={date} className={isToday ? 'text-sm font-bold underline underline-offset-4' : 'text-sm font-semibold'}>{Number(date.slice(-2))}</time>
          {count > 0 && <span className="w-full truncate text-xs">{count} 次</span>}
        </button>
      </td>
    )
  }

  return (
    <div className="grid gap-4 sm:gap-6">
      <h1 className="text-3xl font-bold text-violet-950">学习日历</h1>
      <Card aria-labelledby="calendar-month" className="p-2 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-2 sm:px-0">
          <h2 id="calendar-month" aria-live="polite" className="text-xl font-bold text-violet-950">{monthLabel}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" className="px-2 sm:px-4" onClick={() => changeMonth(-1)}>上个月</Button>
            <Button variant="secondary" className="px-2 sm:px-4" onClick={() => setSelectedDate(currentDate)}>今天</Button>
            <Button variant="secondary" className="px-2 sm:px-4" onClick={() => changeMonth(1)}>下个月</Button>
          </div>
        </div>
        <table aria-labelledby="calendar-month" className="w-full table-fixed text-center">
          <thead className="text-xs text-slate-600 sm:text-sm">
            <tr>{weekdays.map((day) => <th scope="col" key={day} className="py-2" aria-label={`星期${day}`}>{day}</th>)}</tr>
          </thead>
          <tbody>
            {weeks.map((week, index) => <tr key={index}>{week.map(renderDay)}</tr>)}
          </tbody>
        </table>
      </Card>
      <Card aria-labelledby="calendar-day">
        <h2 id="calendar-day" aria-live="polite" className="mb-3 text-xl font-bold text-violet-950">
          <time dateTime={selectedDate}>{dateFormatter.format(new Date(selectedDate))}</time>
        </h2>
        {!canReadRecords && dataLoading && <Loading label="正在读取作答记录" />}
        {!canReadRecords && !dataLoading && <p role="alert" className="text-sm text-red-700">暂时无法读取作答记录。</p>}
        {canReadRecords && selectedAttempts.length === 0 && <p className="text-sm text-slate-600">当天暂无作答记录。</p>}
        {projection && selectedAttempts.length > 0 && <DailySummary attempts={selectedAttempts} grades={projection.latestSelfGrades} />}
      </Card>
      {canReadRecords && <MonthTrend days={trendDays} monthLabel={monthLabel} selectedDate={selectedDate} />}
    </div>
  )
}

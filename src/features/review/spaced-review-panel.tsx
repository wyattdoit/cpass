import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import type { Bank, QuestionVersionRecord } from '@/domain/content.ts'
import { memoryStage, reviewWeek, type ReviewItem } from '@/domain/spaced-review.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { latestPlan, SUBJECT_LABELS } from '@/features/learning/question-utils.ts'
import { useReviewSchedule } from '@/features/learning/use-review-schedule.ts'

interface PanelProps {
  bank: Bank
  starting: boolean
  onStart(records: readonly QuestionVersionRecord[]): void
}

function Calendar({ items, date }: { items: ReviewItem[]; date: string }) {
  const week = reviewWeek(items, date)
  const next = items.find(item => item.due > date)
  return (
    <section aria-label="复习日历" className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-violet-950">未来 7 天</h3>
        {next && <p className="text-sm text-slate-600">下次复习 <time dateTime={next.due}>{next.due}</time></p>}
      </div>
      <ol className="grid grid-cols-7 gap-1 text-center tabular-nums sm:gap-2">
        {week.map(day => (
          <li key={day.date} className={`grid min-w-0 gap-2 rounded-lg py-3 ${day.count ? 'bg-violet-100 text-violet-950' : 'bg-white/60 text-slate-600'}`}>
            <time className="text-xs" dateTime={day.date}>{day.date.slice(5).replace('-', '/')}</time>
            <strong className="text-sm sm:text-lg">{day.count}<span className="sr-only"> 题</span></strong>
          </li>
        ))}
      </ol>
    </section>
  )
}

function MemoryGroups({ items }: { items: ReviewItem[] }) {
  const fragile = items.filter(item => memoryStage(item.interval) === '易忘').length
  const stable = items.filter(item => memoryStage(item.interval) === '稳定掌握').length
  return (
    <div className="grid gap-2 text-sm text-slate-700">
      <p className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
        <span>易忘 {fragile} 题</span>
        <span>巩固中 {items.length - fragile - stable} 题</span>
        <span>稳定掌握 {stable} 题</span>
      </p>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-violet-800">复习时间怎么算？</summary>
        <p className="max-w-prose leading-6">首次满分从 7 天开始。失分后次日复习（易忘），改对后隔 3 天，再按期拿满分依次隔 7 天、15 天、30 天。3 或 7 天为巩固中，15 或 30 天为稳定掌握。提前做对不跳级，待自评暂不排期。按北京时间计算。</p>
      </details>
    </div>
  )
}

export function SpacedReviewPanel({ bank, starting, onStart }: PanelProps) {
  const { projection } = useLearning()
  const plan = latestPlan(projection)
  const { schedule, date } = useReviewSchedule()
  const [scope, setScope] = useState(plan ? 'plan' : 'all')
  const records = useMemo(() => new Map(bank.questions.map(record => [record.question.id, record])), [bank])
  const items = schedule.filter(item => scope === 'all' || (scope === 'plan' ? plan?.subject_ids.includes(item.subject) : item.subject === scope))
  const due = items.filter(item => item.due <= date)
  const overdue = due.filter(item => item.due < date).length
  const completed = items.filter(item => item.completed === date).length
  const subject = due[0]?.subject
  const batch = due.filter(item => item.subject === subject).slice(0, 20)
  const questions = batch.flatMap(item => records.get(item.id) ?? [])
  const emptyMessage = completed ? '今天的复习已完成。' : '今天没有到期题。'
  return (
    <Card className="grid min-w-0 gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-violet-950">今日复习</h2>
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">复习范围
          <select className="glass-input min-h-11 max-w-full rounded-xl border px-3" disabled={starting} value={scope} onChange={event => setScope(event.target.value)}>
            {plan && <option value="plan">目标科目</option>}
            <option value="all">全部科目</option>
            {bank.subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div>
      <div className="glass-well flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="grid gap-1">
          <p className="font-semibold text-violet-950 tabular-nums">待复习 <strong className="text-2xl text-violet-800">{due.length}</strong> 题 · 今天已复习 {completed} 题</p>
          {overdue > 0 && <p className="text-sm text-slate-700">其中 {overdue} 题逾期，先练最早到期的题。</p>}
        </div>
        {subject && questions.length === batch.length && <Button disabled={starting} aria-busy={starting} onClick={() => onStart(questions)}>
          {starting ? '正在组卷…' : `开始复习 · ${SUBJECT_LABELS[subject]} ${batch.length} 题`}
        </Button>}
      </div>
      {questions.length !== batch.length && <p role="alert">题库已更新，请刷新页面后重试。</p>}
      {subject && questions.length === batch.length && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-violet-800">查看本组题目 · 每组同一科目，最多 20 题</summary>
          <ol className="divide-y divide-slate-200">
            {batch.map((item, index) => (
              <li key={item.id} className="grid gap-1 py-3 text-sm">
                <span className="font-semibold text-violet-800">{item.due} 到期 · {item.interval} 天间隔 · {memoryStage(item.interval)}</span>
                <p className="line-clamp-2 wrap-anywhere">{questions[index]!.question.stem}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
      {!subject && <p className="text-sm text-slate-700">{items.length ? emptyMessage : '暂无复习安排。完成练习并评分后，题目会自动排期。'}</p>}
      <Calendar items={items} date={date} />
      <MemoryGroups items={items} />
    </Card>
  )
}

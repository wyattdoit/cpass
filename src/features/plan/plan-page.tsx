import { useState } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Input } from '@/components/ui/Input.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { useReviewSchedule } from '@/features/learning/use-review-schedule.ts'
import { practicedQuestionIds } from '@/features/practice/practice-progress.ts'
import { planDay } from '@/domain/planner.ts'
import type { Manifest, SubjectId } from '@/domain/content.ts'
import type { Plan } from '@/domain/events.ts'
import type { Projection } from '@/domain/projection.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { DEFAULT_PLAN_ID, latestPlan, today } from '@/features/learning/question-utils.ts'

type PlanMessage = { kind: 'success' | 'error'; text: string }

export function PlanPage() {
  const { manifest, projection } = useLearning()
  const [message, setMessage] = useState<PlanMessage | null>(null)
  const saved = latestPlan(projection)
  if (!manifest) return <Loading label="正在读取学习计划" />
  return (
    <div className="grid gap-4">
      <PlanForm key={saved?.plan_id ?? 'new-plan'} manifest={manifest} projection={projection} saved={saved} onMessage={setMessage} />
      {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={`glass-panel ${message.kind === 'error' ? 'glass-feedback-error' : 'glass-feedback-success'} rounded-xl p-4 ${message.kind === 'error' ? 'text-red-800' : 'text-emerald-900'}`}>{message.text}</p>}
    </div>
  )
}

function PlanForm({ manifest, projection, saved, onMessage }: {
  manifest: Manifest
  projection: Projection | null
  saved: Plan | null
  onMessage: (message: PlanMessage | null) => void
}) {
  const { savePlan } = useLearning()
  const { date, schedule: reviews } = useReviewSchedule()
  const [examDate, setExamDate] = useState(saved?.exam_date ?? today())
  const [subjects, setSubjects] = useState<SubjectId[]>(saved?.subject_ids ?? manifest.subjects.map((subject) => subject.id))
  const [dailyNew, setDailyNew] = useState(saved?.daily_new_questions ?? 10)
  const [dailyReview, setDailyReview] = useState(saved?.daily_review_questions ?? 5)
  const [schedule, setSchedule] = useState<Record<string, string>>(() => Object.fromEntries(manifest.exams.map((exam) => [exam.exam_id, saved?.exam_schedule.find((item) => item.exam_id === exam.exam_id)?.scheduled_date ?? today()])))
  const [saving, setSaving] = useState(false)
  const fallbackSubject = manifest.subjects[0]?.id ?? 'accounting'
  const previewPlan: Plan = {
    plan_id: saved?.plan_id ?? DEFAULT_PLAN_ID,
    exam_date: examDate,
    subject_ids: subjects.length > 0 ? subjects : [fallbackSubject],
    daily_new_questions: dailyNew,
    daily_review_questions: dailyReview,
    plan_version: saved?.plan_version ?? 1,
    exam_schedule: Object.entries(schedule).map(([exam_id, scheduled_date]) => ({ exam_id, scheduled_date })),
  }
  const currentIds = manifest.questions.filter((question) => previewPlan.subject_ids.includes(question.subject_id)).map((question) => question.id)
  const dayPlan = projection ? planDay({
    plan: previewPlan,
    currentQuestionIds: currentIds,
    attemptedQuestionIds: [...practicedQuestionIds(projection)],
    schedule: reviews,
    projection,
    today: date,
  }) : null

  const submit = async () => {
    onMessage(null)
    if (subjects.length === 0) {
      onMessage({ kind: 'error', text: '至少选择一个目标科目' })
      return
    }
    if (dailyNew > 100 || dailyReview > 100) {
      onMessage({ kind: 'error', text: dailyNew > 100 ? '每日新题不能超过 100' : '每日复习不能超过 100' })
      return
    }
    setSaving(true)
    try {
      await savePlan({ ...previewPlan, plan_version: (saved?.plan_version ?? 0) + 1 })
      onMessage({ kind: 'success', text: '学习计划已保存' })
    } catch (cause) {
      onMessage({ kind: 'error', text: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid gap-6">
      <div><h1 className="text-3xl font-bold text-violet-950">学习计划</h1><p className="mt-2 text-slate-600">今天先复习到期题，再练新题。首次满分 7 天后复习，失分次日再练。每日复习设为 0 可关闭计划内复习。</p></div>
      <Card title="计划设置">
        <div className="grid gap-4 sm:grid-cols-3"><Input id="exam-date" label="目标考试日" type="date" value={examDate} onChange={(event) => setExamDate(event.target.value)} /><Input id="daily-new" label="每日新题" type="number" min={0} max={100} value={dailyNew} onChange={(event) => setDailyNew(Math.max(0, Number(event.target.value)))} /><Input id="daily-review" label="每日复习" type="number" min={0} max={100} value={dailyReview} onChange={(event) => setDailyReview(Math.max(0, Number(event.target.value)))} /></div>
        <fieldset className="mt-5"><legend className="font-semibold">目标科目</legend><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{manifest.subjects.map((subject) => <label key={subject.id} className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 p-3"><input type="checkbox" className="size-5" checked={subjects.includes(subject.id)} onChange={() => setSubjects((previous) => previous.includes(subject.id) ? previous.filter((id) => id !== subject.id) : [...previous, subject.id])} />{subject.name}</label>)}</div></fieldset>
      </Card>
      {manifest.exams.length > 0 && (<Card title="模拟考试日程"><div className="grid gap-4">{manifest.exams.map((exam) => <Input key={exam.exam_id} id={`schedule-${exam.exam_id}`} label={exam.title} type="date" value={schedule[exam.exam_id] ?? today()} onChange={(event) => setSchedule((previous) => ({ ...previous, [exam.exam_id]: event.target.value }))} />)}</div></Card>)}
      <Button className="justify-self-start" aria-busy={saving} disabled={saving} onClick={() => void submit()}>{saving ? '正在保存…' : '保存计划'}</Button>
      <Card title="今日任务预览"><p>新题 {dayPlan?.new_question_ids.length ?? 0} 道，复习 {dayPlan?.review_question_ids.length ?? 0} 道，考试 {dayPlan?.exams.length ?? 0} 场。</p>{dayPlan && dayPlan.exams.some((exam) => exam.status === 'overdue') && <p className="mt-2 text-amber-800">有逾期未完成的考试，会继续保留在任务中。</p>}</Card>
    </div>
  )
}

import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Progress } from '@/components/ui/Progress.tsx'
import { planDay } from '@/domain/planner.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { useStatistics } from '@/features/learning/use-statistics.ts'
import { formatDuration, formatPercent, latestPlan, today } from '@/features/learning/question-utils.ts'

export function DashboardPage() {
  const { manifest, projection } = useLearning()
  const statistics = useStatistics()
  const plan = latestPlan(projection)
  const currentIds = manifest?.questions.filter((question) => !plan || plan.subject_ids.includes(question.subject_id)).map((question) => question.id) ?? []
  const attempted = projection?.effectiveAttempts.map((attempt) => attempt.aggregate_id) ?? []
  const unmastered = Object.entries(projection?.questions ?? {}).filter(([, value]) => value.mastery === 'unmastered').map(([id]) => id)
  const dayPlan = plan && projection ? planDay({ plan, currentQuestionIds: currentIds, attemptedQuestionIds: attempted, unmasteredQuestionIds: unmastered, projection, today: today() }) : null
  const activeSessions = Object.values(projection?.sessions ?? {}).filter((session) => session.status === 'active' && session.checkpoint).sort((a, b) => (b.checkpoint?.checkpoint_client_at ?? '').localeCompare(a.checkpoint?.checkpoint_client_at ?? ''))
  const recentSessions = Object.values(projection?.sessions ?? {}).filter((session) => session.status === 'finalized' && session.final).sort((a, b) => (b.final?.final_at ?? '').localeCompare(a.final?.final_at ?? '')).slice(0, 5)

  return (
    <div className="grid gap-6">
      <section className="rounded-2xl bg-violet-700 p-6 text-white sm:p-8">
        <p className="text-sm font-semibold text-violet-100">{today()} · 今日学习</p>
        <h1 className="mt-2 text-3xl font-bold">继续你的 CPA 学习</h1>
        <div className="mt-5 flex flex-wrap gap-5 text-sm"><span>新题 {dayPlan?.new_question_ids.length ?? 0}</span><span>复习 {dayPlan?.review_question_ids.length ?? 0}</span><span>待考试 {dayPlan?.exams.length ?? 0}</span><span>待自评 {statistics?.stats.pending_self_grading_attempts ?? 0}</span></div>
        <div className="mt-6 flex flex-wrap gap-3">{activeSessions[0] && <Button asChild variant="secondary"><Link to={`/session/${activeSessions[0].session_id}`}>继续上次学习</Link></Button>}<Button asChild variant="secondary"><Link to="/bank">开始新练习</Link></Button>{!plan && <Button asChild variant="secondary"><Link to="/plan">设置学习计划</Link></Button>}</div>
      </section>
      <section aria-labelledby="summary-title" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <h2 id="summary-title" className="sr-only">学习概览</h2>
        <Card title="答题时长"><p className="text-2xl font-bold">{formatDuration(statistics?.stats.duration_ms ?? 0)}</p></Card>
        <Card title="客观题正确率"><p className="text-2xl font-bold">{formatPercent(statistics?.stats.objective_correct_rate ?? null)}</p><p className="mt-1 text-sm text-slate-600">{statistics?.stats.objective_attempts ?? 0} 次作答</p></Card>
        <Card title="连续学习"><p className="text-2xl font-bold">{statistics?.streak ?? 0} 天</p></Card>
        <Card title="题库覆盖"><p className="text-2xl font-bold">{formatPercent(statistics?.stats.current_coverage ?? null)}</p><p className="mt-1 text-sm text-slate-600">{statistics?.stats.current_covered_question_ids.length ?? 0} / {manifest?.questions.length ?? 0} 题</p></Card>
      </section>
      {activeSessions.length > 0 && <Card title="进行中的学习"><div className="grid gap-3">{activeSessions.map((session) => <div key={session.session_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3"><span>{session.checkpoint?.mode === 'exam' ? '模拟考试' : '练习'} · {session.checkpoint?.questions.length ?? 0} 题 · 第 {(session.checkpoint?.position ?? 0) + 1} 题</span><Button asChild variant="secondary"><Link to={`/session/${session.session_id}`}>继续</Link></Button></div>)}</div></Card>}
      {dayPlan && dayPlan.exams.length > 0 && <Card title="今日与逾期考试"><div className="grid gap-2">{dayPlan.exams.map((item) => <div key={item.exam_id} className="flex items-center justify-between gap-3"><span>{manifest?.exams.find((exam) => exam.exam_id === item.exam_id)?.title ?? item.exam_id}</span><Badge variant={item.status === 'overdue' ? 'warning' : 'info'}>{item.status === 'overdue' ? '已逾期' : '今日'}</Badge></div>)}</div><Button asChild className="mt-4"><Link to="/exam">前往考试</Link></Button></Card>}
      <section aria-labelledby="subjects-title"><h2 id="subjects-title" className="mb-4 text-xl font-bold text-violet-950">六科进度</h2><div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{manifest?.subjects.map((subject) => {
        const ids = manifest.questions.filter((question) => question.subject_id === subject.id).map((question) => question.id)
        const covered = ids.filter((id) => statistics?.stats.current_covered_question_ids.includes(id)).length
        return <Card key={subject.id} title={subject.name}><Progress value={covered} max={ids.length} label={`${covered} / ${ids.length} 题`} /><p className="mt-3 text-sm leading-6 text-slate-600">{subject.description}</p></Card>
      })}</div></section>
      {recentSessions.length > 0 && <Card title="最近成绩"><div className="grid gap-2">{recentSessions.map((session) => <Link key={session.session_id} className="min-h-11 rounded-xl px-3 py-2 hover:bg-violet-50" to={`/session/${session.session_id}`}>{session.final?.mode === 'exam' ? '模拟考试' : '练习'} · {session.final?.final_at.slice(0, 10)} · 查看结果与解析</Link>)}</div></Card>}
    </div>
  )
}

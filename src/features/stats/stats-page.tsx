import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { useLearning } from '@/features/learning/learning-context.ts'
import { useStatistics } from '@/features/learning/use-statistics.ts'
import { formatDuration, formatPercent } from '@/features/learning/question-utils.ts'

export function StatsPage() {
  const { manifest, projection } = useLearning()
  const statistics = useStatistics()
  if (!manifest || !statistics) return <Empty title="统计数据准备中" description="正在根据有效作答事件计算统计。" />
  const { stats, trend, streak } = statistics
  return (
    <div className="grid gap-6">
      <div><h1 className="text-3xl font-bold text-violet-950">学习统计</h1><p className="mt-2 text-slate-600">只统计有效 attempt；答题时长不等于浏览页面的全部时间。</p></div>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="总体统计">
        <Card title="有效作答"><p className="text-2xl font-bold">{stats.attempt_count}</p><p className="text-sm text-slate-600">覆盖 {stats.distinct_question_count} 道历史题</p></Card>
        <Card title="客观正确率"><p className="text-2xl font-bold">{formatPercent(stats.objective_correct_rate)}</p><p className="text-sm text-slate-600">{stats.objective_correct} / {stats.objective_attempts}</p></Card>
        <Card title="主观自评分率"><p className="text-2xl font-bold">{formatPercent(stats.subjective_score_rate)}</p><p className="text-sm text-slate-600">待自评 {stats.pending_self_grading_attempts}</p></Card>
        <Card title="连续学习"><p className="text-2xl font-bold">{streak} 天</p><p className="text-sm text-slate-600">累计 {formatDuration(stats.duration_ms)}</p></Card>
      </section>
      <Card title="最近 7 天">
        <div className="overflow-x-auto"><table className="w-full min-w-xl text-left text-sm"><thead><tr className="border-b"><th className="p-3">日期</th><th className="p-3">作答数</th><th className="p-3">客观答对</th><th className="p-3">答题时长</th></tr></thead><tbody>{trend.map((day) => <tr key={day.date} className="border-b border-slate-100"><td className="p-3">{day.date}</td><td className="p-3">{day.attempts}</td><td className="p-3">{day.objective_correct}</td><td className="p-3">{formatDuration(day.duration_ms)}</td></tr>)}</tbody></table></div>
      </Card>
      <section aria-labelledby="subject-stats"><h2 id="subject-stats" className="text-xl font-bold text-violet-950">分科统计</h2><div className="mt-4 grid gap-4 md:grid-cols-2">{manifest.subjects.map((subject) => {
        const ids = manifest.questions.filter((question) => question.subject_id === subject.id).map((question) => question.id)
        const attempts = projection?.effectiveAttempts.filter((attempt) => attempt.payload.subject_id === subject.id) ?? []
        const objective = attempts.filter((attempt) => attempt.payload.question_type !== 'subjective')
        const correct = objective.filter((attempt) => attempt.payload.correct).length
        const covered = new Set(attempts.map((attempt) => attempt.aggregate_id)).size
        const mastered = ids.filter((id) => projection?.questions[id]?.mastery === 'mastered').length
        const hasWrong = ids.some((id) => projection?.questions[id]?.mastery === 'unmastered')
        const hasUnseen = ids.some((id) => !projection?.questions[id])
        const nextStatus = hasWrong ? 'incorrect' : hasUnseen ? 'unseen' : 'all'
        const action = hasWrong ? '补练本科错题' : hasUnseen ? '继续本科新题' : '复习本科题目'
        return <Card key={subject.id} title={subject.name}><div className="flex flex-wrap gap-2"><Badge variant="info">覆盖 {covered} / {ids.length}</Badge><Badge>客观 {formatPercent(objective.length ? correct / objective.length : null)}</Badge><Badge variant="success">掌握 {mastered}</Badge></div><Button asChild variant="secondary" className="mt-4"><Link to={`/bank?subject=${subject.id}&status=${nextStatus}`}>{action}</Link></Button></Card>
      })}</div></section>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { Progress } from '@/components/ui/Progress.tsx'
import { MAX_SESSION_QUESTIONS } from '@/domain/primitives.ts'
import { useReviewSchedule } from '@/features/learning/use-review-schedule.ts'
import { planDay } from '@/domain/planner.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { sessionOrder } from '@/domain/session-order.ts'
import { useStatistics } from '@/features/learning/use-statistics.ts'
import { formatDuration, formatPercent, latestPlan, recordForQuestion, sessionDefinitions } from '@/features/learning/question-utils.ts'
import { practicedQuestionIds } from '@/features/practice/practice-progress.ts'
import { buildSubjectProgress } from './subject-progress.ts'
import { SubjectSettings } from './subject-settings.tsx'

export function DashboardPage() {
  const { manifest, projection, contentLoading, dataLoading, loadBank, createSession } = useLearning()
  const statistics = useStatistics()
  const navigate = useNavigate()
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const { date, schedule } = useReviewSchedule()
  const plan = latestPlan(projection)
  const hasLearningHistory = (projection?.effectiveAttempts.length ?? 0) > 0 || Object.keys(projection?.sessions ?? {}).length > 0
  const subjectProgress = useMemo(
    () => manifest && projection
      ? buildSubjectProgress(manifest, projection, plan?.subject_ids ?? manifest.subjects.map((subject) => subject.id))
      : [],
    [manifest, projection, plan],
  )
  const currentIds = manifest?.questions.filter((question) => !plan || plan.subject_ids.includes(question.subject_id)).map((question) => question.id) ?? []
  const attempted = [...practicedQuestionIds(projection)]
  const dayPlan = plan && projection ? planDay({ plan, currentQuestionIds: currentIds, attemptedQuestionIds: attempted, schedule, projection, today: date }) : null
  const dailyIds = [...(dayPlan?.review_question_ids ?? []), ...(dayPlan?.new_question_ids ?? [])]
  const overdue = schedule.filter(item => item.due < date && (!plan || plan.subject_ids.includes(item.subject))).length
  const questionsById = new Map(manifest?.questions.map((question) => [question.id, question]))
  const firstDailyId = dailyIds[0]
  const nextSubject = firstDailyId ? questionsById.get(firstDailyId)?.subject_id : undefined
  const nextBatchIds = dailyIds.filter((id) => questionsById.get(id)?.subject_id === nextSubject).slice(0, MAX_SESSION_QUESTIONS)
  const activeSessions = Object.values(projection?.sessions ?? {}).filter((session) => session.status === 'active' && session.checkpoint).sort((a, b) => (b.checkpoint?.checkpoint_client_at ?? '').localeCompare(a.checkpoint?.checkpoint_client_at ?? ''))
  const recentSessions = Object.values(projection?.sessions ?? {}).filter((session) => session.status === 'finalized' && session.final).sort((a, b) => (b.final?.final_at ?? '').localeCompare(a.final?.final_at ?? '')).slice(0, 5)
  const coveredIds = new Set(statistics?.stats.current_covered_question_ids)
  const tasks = [
    ['新题', dayPlan?.new_question_ids.length ?? 0],
    ['复习', dayPlan?.review_question_ids.length ?? 0],
    ['待自评', statistics?.stats.pending_self_grading_attempts ?? 0],
  ] as const
  const startDailyPlan = async () => {
    if (!nextSubject || nextBatchIds.length === 0) return
    setStarting(true)
    setStartError(null)
    try {
      const bank = await loadBank()
      const records = nextBatchIds.map((id) => {
        const record = recordForQuestion(bank, id)
        if (!record) throw new Error(`当前题库缺少题目 ${id}`)
        return record
      })
      const sessionId = await createSession({
        mode: 'practice',
        bank_release: bank.release,
        subject_id: nextSubject,
        questions: sessionDefinitions(records),
        preserve_question_order: true,
      })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setStartError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setStarting(false)
    }
  }

  if (!plan && !hasLearningHistory && (contentLoading || dataLoading)) return <Loading label="正在读取个人学习空间" />
  if (!plan && !hasLearningHistory) {
    return manifest
      ? <SubjectSettings manifest={manifest} saved={null} />
      : <Empty title="暂时无法显示个人首页" description="题库目录加载失败，请稍后重试。" />
  }

  const summary = [
    { label: '答题时长', value: formatDuration(statistics?.stats.duration_ms ?? 0) },
    {
      label: '客观题正确率',
      value: formatPercent(statistics?.stats.objective_correct_rate ?? null),
      detail: `${statistics?.stats.objective_attempts ?? 0} 次作答`,
    },
    { label: '连续学习', value: `${statistics?.streak ?? 0} 天` },
    {
      label: '题库覆盖',
      value: formatPercent(statistics?.stats.current_coverage ?? null),
      detail: `${coveredIds.size} / ${manifest?.questions.length ?? 0} 题`,
    },
  ]

  return (
    <div className="grid gap-6 sm:gap-8">
      <section aria-labelledby="dashboard-title" className="home-intro grid gap-6 rounded-3xl p-4 sm:p-8 lg:grid-cols-[1fr_auto] lg:items-end">
        <div>
          <time dateTime={date} className="text-sm font-semibold tabular-nums text-violet-800">{date}</time>
          <h1 id="dashboard-title" className="mt-2 text-3xl font-bold tracking-tight text-violet-950 sm:text-4xl">今日学习</h1>
          <div className="mt-5 flex flex-wrap gap-2">
            {activeSessions[0] && (
              <Button asChild><Link to={`/session/${activeSessions[0].session_id}`}>继续上次学习</Link></Button>
            )}
            {nextBatchIds.length > 0 && (
              <Button variant={activeSessions.length > 0 ? 'secondary' : 'primary'} aria-busy={starting} disabled={starting} onClick={() => void startDailyPlan()}>
                {starting ? '正在组卷…' : `开始今日学习（${nextBatchIds.length} 题）`}
              </Button>
            )}
            <Button asChild variant="secondary">
              <Link to="/bank">自由选题</Link>
            </Button>
            {manifest && (plan
              ? <SubjectSettings manifest={manifest} saved={plan} />
              : <Button asChild variant="ghost"><Link to="/plan">设置学习计划</Link></Button>)}
          </div>
          {nextBatchIds.length > 0 && <p className="mt-3 text-sm text-slate-600">今日任务按科目分场练习，完成本科后可继续下一科。</p>}
          <Link className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-violet-800 underline underline-offset-4" to="/review?type=spaced">
            间隔复习与未来 7 天安排{overdue > 0 && ` · ${overdue} 题逾期`}
          </Link>
          {startError && <p role="alert" className="mt-3 text-sm text-red-700">{startError}</p>}
        </div>
        <dl className="glass-stat grid grid-cols-3 divide-x divide-violet-100/70 rounded-xl py-3 text-center">
          {tasks.map(([label, value]) => (
            <div key={label} className="px-1 sm:px-4">
              <dt className="text-xs font-medium text-slate-600 sm:text-sm">{label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-violet-950">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="subjects-title">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="subjects-title" className="text-xl font-bold text-violet-950">目标科目进度</h2>
            <p className="mt-1 text-sm text-slate-600">按当前题库统计有效作答，正确率仅包含客观题。</p>
          </div>
          <Button asChild variant="ghost"><Link to="/plan">调整学习计划</Link></Button>
        </div>
        {manifest ? <div className={`grid gap-3 sm:grid-cols-2 ${subjectProgress.length === 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
          {subjectProgress.map((progress) => {
            const subject = manifest.subjects.find((item) => item.id === progress.subjectId)
            if (!subject) return null
            return (
              <Card key={subject.id} title={subject.name} className="flex flex-col p-4 sm:p-5">
                <Progress value={progress.covered} max={progress.total} label={`${subject.name}题库覆盖率`} />
                <p className="mt-2 text-sm tabular-nums text-slate-600">{progress.covered} / {progress.total} 题</p>
                <dl className="glass-stat mt-4 grid grid-cols-2 gap-3 rounded-xl p-3">
                  <div>
                    <dt className="text-xs text-slate-600">客观题正确率</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums text-violet-950">
                      {progress.objectiveCorrectRate === null ? '—' : formatPercent(progress.objectiveCorrectRate)}
                    </dd>
                    <dd className="mt-1 text-xs text-slate-600">{progress.objectiveAttempts} 次作答</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-600">需要巩固</dt>
                    <dd className="mt-1 text-xl font-semibold tabular-nums text-violet-950">{progress.unmastered}</dd>
                    <dd className="mt-1 text-xs text-slate-600">未掌握 {progress.unmastered} 题</dd>
                  </div>
                </dl>
                <div className="mt-auto self-start pt-3">
                  <Button asChild variant="ghost" className="px-0"><Link to={`/practice?subject=${subject.id}`}>练习{subject.name}<span aria-hidden="true"> →</span></Link></Button>
                </div>
              </Card>
            )
          })}
        </div> : (
          <p role="status" className="text-sm text-slate-600">{contentLoading ? '正在加载目标科目进度…' : '暂时无法显示目标科目进度。'}</p>
        )}
      </section>
      <section aria-labelledby="summary-title">
        <h2 id="summary-title" className="mb-3 text-xl font-bold text-violet-950">学习概览</h2>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {summary.map(({ label, value, detail }) => (
            <div key={label} className="glass-stat rounded-2xl p-4 sm:p-5">
              <dt className="text-sm font-medium text-slate-600">{label}</dt>
              <dd className="mt-2 font-semibold tabular-nums">
                <span className="text-xl text-slate-900 sm:text-2xl">{value}</span>
                {detail && <span className="mt-1 block text-sm font-normal text-slate-600">{detail}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {activeSessions.length > 0 && (
        <Card aria-labelledby="active-sessions-title">
          <h2 id="active-sessions-title" className="text-xl font-bold text-violet-950">进行中的学习</h2>
          <div className="mt-3 divide-y divide-slate-200">
            {activeSessions.map(({ session_id, checkpoint }) => {
              if (!checkpoint) return null
              const types = checkpoint.questions.map(({ question_id }) => questionsById.get(question_id)?.type)
              const index = types.every((type) => type !== undefined)
                ? sessionOrder(checkpoint.mode, types).findIndex(({ position }) => position === checkpoint.position)
                : -1
              return (
                <div key={session_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-slate-700">
                  <span>{checkpoint.mode === 'exam' ? '模拟考试' : '练习'} · {checkpoint.questions.length} 题{index >= 0 && ` · 第 ${index + 1} 题`}</span>
                  <Button asChild variant="secondary"><Link to={`/session/${session_id}`}>继续</Link></Button>
                </div>
              )
            })}
          </div>
        </Card>
      )}
      {dayPlan && dayPlan.exams.length > 0 && (
        <Card aria-labelledby="planned-exams-title">
          <h2 id="planned-exams-title" className="text-xl font-bold text-violet-950">今日与逾期考试</h2>
          <div className="mt-3 divide-y divide-slate-200">
            {dayPlan.exams.map((item) => (
              <div key={item.exam_id} className="flex items-center justify-between gap-3 py-2 text-sm text-slate-700">
                <span>{manifest?.exams.find((exam) => exam.exam_id === item.exam_id)?.title ?? item.exam_id}</span>
                <Badge className="shrink-0" variant={item.status === 'overdue' ? 'warning' : 'info'}>
                  {item.status === 'overdue' ? '已逾期' : '今日'}
                </Badge>
              </div>
            ))}
          </div>
          <Button asChild className="mt-3"><Link to="/exam">前往考试</Link></Button>
        </Card>
      )}
      {recentSessions.length > 0 && (
        <Card aria-labelledby="recent-sessions-title">
          <h2 id="recent-sessions-title" className="text-xl font-bold text-violet-950">最近成绩</h2>
          <div className="mt-3 grid gap-1">
            {recentSessions.map((session) => (
              <Link key={session.session_id} className="flex min-h-11 items-center rounded-xl px-3 py-2 text-sm text-slate-700 transition-colors hover:bg-white/60" to={`/session/${session.session_id}`}>
                {session.final?.mode === 'exam' ? '模拟考试' : '练习'} · {session.final?.final_at.slice(0, 10)} · 查看结果与解析
              </Link>
            ))}
          </div>
        </Card>
      )}
    </div>
  )
}

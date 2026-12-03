import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import type { Manifest, SubjectId } from '@/domain/content.ts'
import { useAuth } from '@/features/auth/auth-context.ts'
import { cpaRegistration } from '@/features/notices/cpa-registration.ts'
import { GuestResumeLink } from './guest-resume-link.tsx'
import { SUBJECT_LABELS } from '@/features/learning/question-utils.ts'

const subjects = Object.entries(SUBJECT_LABELS) as [SubjectId, string][]

type HomeSummary = Pick<Manifest, 'totals' | 'subjects' | 'exams'>

let summaryRequest: Promise<HomeSummary> | undefined

function loadHomeSummary() {
  summaryRequest ??= fetch('./content/home-summary.json', { cache: 'no-cache' }).then((response) => {
    if (!response.ok) throw new Error('无法读取题库目录')
    return response.json() as Promise<HomeSummary>
  }).catch((error: unknown) => {
    summaryRequest = undefined
    throw error
  })
  return summaryRequest
}

export function PublicHome() {
  const { status } = useAuth()
  const [manifest, setManifest] = useState<HomeSummary>()
  const [summaryState, setSummaryState] = useState<'loading' | 'failed'>('loading')
  const [retryCount, setRetryCount] = useState(0)
  const { year, registration } = cpaRegistration

  useEffect(() => {
    let active = true
    void loadHomeSummary().then((summary) => {
      if (active) setManifest(summary)
    }).catch(() => {
      if (active) setSummaryState('failed')
    })
    return () => { active = false }
  }, [retryCount])

  const totals = manifest ? [
    ['科目', manifest.totals.subjects],
    ['章节', manifest.totals.chapters],
    ['练习题', manifest.totals.questions],
    ['模拟卷', manifest.totals.exams],
  ] as const : []

  return (
    <div className="grid gap-8 sm:gap-10">
      <section aria-labelledby="home-title" className="home-intro grid gap-8 rounded-3xl border border-violet-100 px-4 py-6 sm:p-8 lg:grid-cols-[2fr_3fr] lg:items-center lg:gap-8 xl:p-10">
        <div>
          <p className="text-sm font-semibold text-violet-800">注册会计师考试 · 专业阶段</p>
          <h1 id="home-title" className="mt-3 text-4xl font-bold tracking-tight text-violet-950 sm:text-5xl lg:text-6xl">CPA PASS</h1>
          <p className="mt-4 max-w-md leading-7 text-slate-700 sm:text-lg">
            按章节练习，用做题记录组一套复习题，或参加限时模拟考试。登录后，学习记录可跨设备同步。
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button asChild><Link to="/practice">智能练习 <span aria-hidden="true">→</span></Link></Button>
            <Button asChild variant="secondary"><Link to="/bank">浏览题库</Link></Button>
            {status === 'authenticated'
              ? <Button asChild variant="ghost"><Link to="/study">进入我的学习</Link></Button>
              : <GuestResumeLink />}
          </div>
        </div>

        <section aria-labelledby="public-subjects-title" className="glass-panel min-w-0 rounded-2xl p-4 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 id="public-subjects-title" className="text-xl font-bold tracking-tight text-violet-950">公开题库一览</h2>
            <p className="text-sm text-slate-600">原创示例 · 访客可练</p>
          </div>
          {manifest ? (
            <dl className="mt-4 grid grid-cols-4 divide-x divide-violet-100 rounded-xl border border-violet-100 bg-white/55 py-2 text-center">
              {totals.map(([label, value]) => (
                <div key={label} className="flex flex-col-reverse gap-1 px-1">
                  <dt className="text-xs text-slate-600">{label}</dt>
                  <dd className="text-lg font-semibold tabular-nums text-violet-950 sm:text-xl">{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className="mt-3 flex min-h-11 flex-wrap items-center gap-2">
              <p role="status" className="text-sm text-slate-600">
                {summaryState === 'failed' ? '暂时无法读取题库数量。' : '正在读取题库目录…'}
              </p>
              {summaryState === 'failed' && <Button variant="ghost" onClick={() => {
                setSummaryState('loading')
                setRetryCount((value) => value + 1)
              }}>重试</Button>}
            </div>
          )}
          <ul role="list" className="mt-4 grid gap-2 min-[520px]:grid-cols-2">
            {subjects.map(([id, name]) => {
              const summary = manifest?.subjects.find((subject) => subject.id === id)
              return (
                <li key={id}>
                  <Link to={`/bank?subject=${id}`} className="group flex h-full min-h-11 flex-col gap-2 rounded-xl border border-violet-100 bg-white/55 px-3 py-2.5 transition-colors hover:border-violet-300 hover:bg-violet-50 sm:px-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="block text-sm font-semibold text-violet-950">{name}</span>
                        {summary && <span className="mt-1 block text-xs tabular-nums text-violet-800">{summary.chapter_count} 章 · {summary.question_count} 题</span>}
                      </div>
                      <span aria-hidden="true" className="shrink-0 text-violet-700 group-hover:translate-x-0.5 motion-safe:transition-transform">→</span>
                    </div>
                    {summary && <p className="text-xs leading-5 text-slate-600">{summary.description}</p>}
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      </section>

      <section aria-labelledby="current-notice-title">
        <Link to="/notices" className="home-notice group grid gap-4 rounded-2xl p-4 transition-colors sm:grid-cols-[1fr_auto] sm:items-center sm:px-6 sm:py-5">
          <div>
            <h2 id="current-notice-title" className="font-bold text-violet-950">{year} 年 CPA 考试报名</h2>
            <p className="mt-1 text-sm leading-6 text-slate-700">
              <time dateTime={registration.start}>{registration.startLabel}</time> — <time dateTime={registration.end}>{registration.endLabel}</time>
            </p>
          </div>
          <span className="flex items-center gap-2 text-sm font-semibold text-violet-800">
            查看报名与考试日程 <span aria-hidden="true" className="transition-transform group-hover:translate-x-1">→</span>
          </span>
        </Link>
      </section>

      {!!manifest?.exams.length && (
        <section aria-labelledby="public-exams-title" className="glass-panel rounded-2xl p-4 sm:p-6">
          <h2 id="public-exams-title" className="text-xl font-bold text-violet-950">模拟考试</h2>
          <ul role="list" className="mt-3 divide-y divide-violet-100">
            {manifest.exams.slice(0, 3).map((exam) => (
              <li key={exam.exam_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                <p className="font-semibold text-slate-800">{exam.title}</p>
                <p className="text-sm tabular-nums text-slate-600">{exam.question_count} 题 · {exam.duration_minutes} 分钟 · 满分 {exam.total_score} 分</p>
              </li>
            ))}
          </ul>
          <Button asChild variant="secondary" className="mt-2"><Link to="/exam">进入模拟考试</Link></Button>
        </section>
      )}
    </div>
  )
}

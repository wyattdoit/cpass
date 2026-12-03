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
  const [summaryFailed, setSummaryFailed] = useState(false)
  const { year, registration } = cpaRegistration

  useEffect(() => {
    let active = true
    void loadHomeSummary().then((summary) => {
      if (active) setManifest(summary)
    }).catch(() => {
      if (active) setSummaryFailed(true)
    })
    return () => { active = false }
  }, [])

  const totals = manifest ? [
    ['科目', manifest.totals.subjects],
    ['章节', manifest.totals.chapters],
    ['练习题', manifest.totals.questions],
    ['模拟卷', manifest.totals.exams],
  ] as const : []

  return (
    <div className="grid gap-8 sm:gap-10">
      <section aria-labelledby="home-title" className="home-intro grid gap-8 rounded-3xl border border-violet-100 px-6 py-8 sm:p-10 lg:grid-cols-[3fr_2fr] lg:items-center lg:gap-12">
        <div>
          <p className="text-sm font-semibold text-violet-800">注册会计师考试 · 专业阶段</p>
          <h1 id="home-title" className="mt-3 text-4xl font-bold tracking-tight text-violet-950 sm:text-5xl lg:text-6xl">CPA PASS</h1>
          <p className="mt-4 max-w-md leading-7 text-slate-700 sm:text-lg">
            浏览六科题库，按章节练习，或做一套限时模拟卷。访客练习保存在当前浏览器，登录后可使用个人学习台与跨设备同步。
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button asChild><Link to="/bank">浏览题库 <span aria-hidden="true">→</span></Link></Button>
            <Button asChild variant="secondary"><Link to="/exam">查看模拟卷</Link></Button>
            {status === 'authenticated'
              ? <Button asChild variant="ghost"><Link to="/study">进入我的学习</Link></Button>
              : <GuestResumeLink />}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-4 sm:p-6">
          <h2 className="text-base font-bold text-violet-950">公开题库一览</h2>
          {manifest ? (
            <dl className="mt-3 grid grid-cols-2 gap-3">
              {totals.map(([label, value]) => (
                <div key={label} className="glass-stat flex flex-col-reverse gap-1 rounded-xl px-4 py-3">
                  <dt className="text-sm text-slate-600">{label}</dt>
                  <dd className="text-2xl font-semibold tabular-nums text-violet-950">{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p role="status" className="mt-3 text-sm text-slate-600">
              {summaryFailed ? '暂时无法读取题库目录。' : '正在读取题库目录…'}
            </p>
          )}
        </div>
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

      <section aria-labelledby="public-subjects-title">
        <h2 id="public-subjects-title" className="text-2xl font-bold tracking-tight text-violet-950">专业阶段六科</h2>
        <ul role="list" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {subjects.map(([id, name]) => {
            const summary = manifest?.subjects.find((subject) => subject.id === id)
            return (
              <li key={id}>
                <Link to={`/bank?subject=${id}`} className="glass-panel glass-panel-interactive group flex h-full min-h-11 flex-col rounded-2xl p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-bold text-violet-950">{name}</span>
                    <span aria-hidden="true" className="text-violet-700 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5">↗</span>
                  </div>
                  {summary && (
                    <>
                      <p className="mt-2 flex-1 text-sm leading-6 text-slate-600">{summary.description}</p>
                      <p className="mt-3 text-xs font-semibold tabular-nums text-violet-800">{summary.chapter_count} 章 · {summary.question_count} 题</p>
                    </>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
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

import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { cpaRegistration } from './cpa-registration.ts'

export function NoticesPage() {
  const { year, publishedAt, announcementUrl, registrationUrl, registration, makeup, payment } = cpaRegistration

  return (
    <article aria-labelledby="notices-title" className="mx-auto grid max-w-4xl gap-6">
      <div><Button asChild variant="ghost"><Link to="/">← 返回首页</Link></Button></div>
      <header className="home-intro rounded-3xl border p-6 sm:p-10">
        <p className="text-sm font-semibold text-violet-800">
          CPA 考试通知 · <time dateTime={publishedAt}>2026 年 12 月 3 日</time>发布
        </p>
        <h1 id="notices-title" className="mt-3 text-3xl font-bold tracking-tight text-violet-950 sm:text-5xl">
          {year} 年注册会计师考试报名与考试安排
        </h1>
        <p className="mt-4 max-w-xl text-sm leading-7 text-slate-700 sm:text-base">
          报名和交费是两个步骤，请分别按北京时间在规定时段内完成。
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button asChild><a href={registrationUrl}>进入官方网报系统 <span aria-hidden="true">↗</span></a></Button>
          <Button asChild variant="secondary"><a href={announcementUrl}>查看中注协公告 <span aria-hidden="true">↗</span></a></Button>
        </div>
      </header>

      <section aria-labelledby="schedule-title" className="glass-panel rounded-3xl p-6 sm:p-8">
        <h2 id="schedule-title" className="text-xl font-bold text-violet-950 sm:text-2xl">考试日程</h2>
        <dl className="mt-4 divide-y divide-violet-100">
          {[registration, makeup, payment].map(({ label, start, end, startLabel, endLabel, hours }) => (
            <div key={label} className="grid gap-1 py-4 sm:grid-cols-[8rem_1fr] sm:gap-4">
              <dt className="font-semibold text-violet-950">{label}</dt>
              <dd className="text-sm leading-6 text-slate-700 sm:text-base">
                <time dateTime={start}>{startLabel}</time>
                {' — '}
                <time dateTime={end}>{endLabel}</time>
                {hours && `（${hours}）`}
              </dd>
            </div>
          ))}
          <div className="grid gap-1 py-4 sm:grid-cols-[8rem_1fr] sm:gap-4">
            <dt className="font-semibold text-violet-950">考试</dt>
            <dd className="grid gap-1 text-sm leading-6 text-slate-700 sm:text-base">
              <p>内地及港澳地区专业阶段 · <time dateTime="2027-08-28">8 月 28 日</time> — <time dateTime="2027-08-29">8 月 29 日</time></p>
              <p>内地及港澳地区综合阶段 · <time dateTime="2027-08-29">8 月 29 日</time></p>
              <p>欧洲考区专业阶段 · <time dateTime="2027-09-04">9 月 4 日</time> — <time dateTime="2027-09-05">9 月 5 日</time>（比利时时间）</p>
              <p>欧洲考区综合阶段 · <time dateTime="2027-09-05">9 月 5 日</time>（比利时时间）</p>
            </dd>
          </div>
        </dl>
        <p className="border-t border-violet-100 pt-4 text-sm leading-6 text-slate-600">
          中注协拟于 2027 年 3 月发布报名简章。报名条件、材料和各科考试时间以简章为准。
        </p>
      </section>
    </article>
  )
}

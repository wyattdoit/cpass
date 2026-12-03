import { Link } from 'react-router-dom'
import { cpaRegistration } from '@/features/notices/cpa-registration.ts'
import { Button } from '@/components/ui/Button.tsx'

const footerLink = 'flex min-h-11 items-center text-sm text-violet-100 underline-offset-4 hover:text-white hover:underline'

export function SiteFooter({ onBackToTop }: { onBackToTop(): void }) {
  return (
    <footer className="site-footer text-violet-100">
      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 sm:pt-10">
        <div className="grid gap-6 pb-6 sm:grid-cols-[minmax(12rem,1.5fr)_1fr_1fr] sm:gap-8">
          <div>
            <Link to="/" className="inline-flex min-h-11 items-center text-xl font-bold tracking-tight text-white">CPA PASS · 必过</Link>
            <p className="mt-1 max-w-xs text-sm leading-6">注册会计师专业阶段备考工具</p>
          </div>
          <nav aria-label="备考工具">
            <p className="font-semibold text-white">备考工具</p>
            <ul role="list" className="mt-2">
              <li><Link className={footerLink} to="/bank">六科题库</Link></li>
              <li><Link className={footerLink} to="/exam">模拟考试</Link></li>
            </ul>
          </nav>
          <nav aria-label="考试信息">
            <p className="font-semibold text-white">考试信息</p>
            <ul role="list" className="mt-2">
              <li><Link className={footerLink} to="/notices">报名与考试日程</Link></li>
              <li><a className={footerLink} href={cpaRegistration.registrationUrl}>官方网报系统 <span aria-hidden="true" className="ml-2">↗</span></a></li>
            </ul>
          </nav>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/20 py-3">
          <p className="text-sm">由 <a className="font-semibold text-white underline underline-offset-4" href="https://cpa.sde.run">cpa.sde.run</a> 开发提供</p>
          <Button variant="ghost" className="site-footer-top" onClick={onBackToTop}><span aria-hidden="true">↑</span> 返回顶部</Button>
        </div>
      </div>
    </footer>
  )
}

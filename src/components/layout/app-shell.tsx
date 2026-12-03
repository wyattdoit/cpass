import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Dialog } from '@/components/ui/Dialog.tsx'
import { AccountPanel } from '@/features/auth/auth-components.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'

const publicNavigation = [
  ['/', '首页'],
  ['/bank', '题库'],
  ['/exam', '模拟考试'],
] as const

const personalNavigation = [
  ['/study', '学习台'],
  ['/review', '错题集'],
  ['/stats', '统计'],
  ['/plan', '计划'],
  ['/settings', '设置'],
] as const

export function AppShell({ updatePrompt }: { updatePrompt?: ReactNode }) {
  const { status } = useAuth()
  const [accountOpen, setAccountOpen] = useState(false)
  const signedIn = status === 'authenticated'
  const { pathname } = useLocation()

  useEffect(() => {
    document.documentElement.scrollTop = 0
  }, [pathname])

  return (
    <div className="app-canvas flex min-h-screen flex-col text-slate-900">
      <header className="site-glass sticky top-0 z-20">
        <div className="mx-auto grid max-w-7xl grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-2 sm:grid-cols-[1fr_auto_1fr] sm:px-6">
          <NavLink to="/" className="col-start-1 row-start-1 flex min-h-11 w-fit items-center gap-2 font-bold tracking-tight text-violet-950">
            <img aria-hidden="true" src="./favicon.svg" className="size-9 rounded-xl" alt="" />
            <span>CPA PASS</span>
          </NavLink>
          <nav aria-label="主导航" className="site-nav col-span-2 row-start-2 flex w-fit max-w-full gap-1 rounded-full p-1 sm:col-span-1 sm:col-start-2 sm:row-start-1">
            {(signedIn ? publicNavigation : [...publicNavigation, ['/review', '错题集'] as const]).map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                end
                className={({ isActive }) => `site-nav-link flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm font-semibold sm:px-4 ${isActive ? 'site-nav-link-active' : 'text-slate-700'}`}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="col-start-2 row-start-1 justify-self-end sm:col-start-3">
            {signedIn ? (
              <Button asChild variant="secondary" className="site-account-button"><NavLink to="/study">我的学习</NavLink></Button>
            ) : (
              <Button variant="secondary" className="site-account-button" aria-haspopup="dialog" onClick={() => setAccountOpen(true)}>登录</Button>
            )}
          </div>
        </div>
      </header>
      {!signedIn && (
        <Dialog open={accountOpen} onClose={() => setAccountOpen(false)} title="学习账号">
          <AccountPanel />
        </Dialog>
      )}
      {updatePrompt}
      <main className="app-main mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>
      <footer className="border-t border-white/60 px-4 py-6 text-sm text-slate-600">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <p className="font-semibold text-violet-950">CPA PASS · 必过</p>
          <p>由 <a className="font-semibold text-violet-800 underline underline-offset-4" href="https://cpa.sde.run">cpa.sde.run</a> 开发提供</p>
        </div>
      </footer>
    </div>
  )
}

export function PersonalNavigation() {
  return (
    <nav aria-label="我的学习" className="glass-panel grid grid-cols-5 gap-1 rounded-2xl p-1.5">
      {personalNavigation.map(([to, label]) => (
        <NavLink
          key={to}
          to={to}
          end
          className={({ isActive }) => `site-nav-link flex min-h-11 items-center justify-center rounded-xl px-1 text-xs font-semibold sm:px-3 sm:text-sm ${isActive ? 'site-nav-link-active' : 'text-slate-700'}`}
        >
          {label}
        </NavLink>
      ))}
    </nav>
  )
}

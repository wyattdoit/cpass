import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'

import { SiteFooter } from './site-footer.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Dialog } from '@/components/ui/Dialog.tsx'
import { AccountAvatar } from '@/features/auth/account-avatar.tsx'
import { AccountPanel } from '@/features/auth/auth-components.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'

const publicNavigation = [
  ['/', '首页'],
  ['/bank', '题库'],
  ['/practice', '智能练习'],
  ['/exam', '模拟考试'],
  ['/notices', '考试通知'],
] as const

const learningNavigation = [
  ['/study', '我的学习'],
  ['/review', '错题集'],
  ['/stats', '统计'],
  ['/plan', '计划'],
  ['/calendar', '日历'],
] as const

const navItemClass = 'site-nav-link flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-1.5 text-sm font-semibold min-[360px]:px-2 sm:px-4'

function navItemStyle({ isActive }: { isActive: boolean }) {
  return `${navItemClass} ${isActive ? 'site-nav-link-active' : 'text-slate-700'}`
}

function LearningNavigation() {
  const location = useLocation()
  const menu = useRef<HTMLDetailsElement>(null)
  const trigger = useRef<HTMLElement>(null)
  const active = learningNavigation.some(([to]) => to === location.pathname)

  useEffect(() => {
    if (menu.current) menu.current.open = false
  }, [location])

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const details = menu.current
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) {
        details.open = false
      }
    }

    document.addEventListener('pointerdown', dismissOutside)
    return () => document.removeEventListener('pointerdown', dismissOutside)
  }, [])

  function closeAndFocus() {
    trigger.current?.focus()
    if (menu.current) menu.current.open = false
  }

  return (
    <details
      ref={menu}
      className="group shrink-0 sm:relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault()
          closeAndFocus()
        }
      }}
    >
      <summary ref={trigger} className={`${navItemStyle({ isActive: active })} cursor-pointer list-none gap-1 [&::-webkit-details-marker]:hidden`}>
        学习中心
        <span aria-hidden="true" className="size-2 -translate-y-0.5 rotate-45 border-r-2 border-b-2 group-open:translate-y-0.5 group-open:-rotate-135" />
      </summary>
      <ul className="site-nav-panel absolute top-full right-0 z-10 mt-2 w-44 rounded-2xl p-1">
        {learningNavigation.map(([to, label]) => (
          <li key={to}>
            <NavLink
              to={to}
              end
              onClick={closeAndFocus}
              className={({ isActive }) => `flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold hover:bg-violet-50 ${isActive ? 'bg-violet-100 text-violet-900' : 'text-slate-700'}`}
            >
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function AppShell({ updatePrompt }: { updatePrompt?: ReactNode }) {
  const { status, displayName, avatarVariant } = useAuth()
  const [accountOpen, setAccountOpen] = useState(false)
  const signedIn = status === 'authenticated'
  const { pathname } = useLocation()
  const previousPath = useRef(pathname)
  const brand = useRef<HTMLAnchorElement>(null)
  const main = useRef<HTMLElement>(null)

  useEffect(() => {
    if (previousPath.current === pathname) return
    previousPath.current = pathname
    main.current?.focus({ preventScroll: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [pathname])

  return (
    <div className="app-canvas flex min-h-screen flex-col text-slate-900">
      <a
        href="#main-content"
        className="skip-link"
        onClick={(event) => {
          event.preventDefault()
          main.current?.focus({ preventScroll: true })
          main.current?.scrollIntoView({ behavior: 'instant' })
        }}
      >
        跳到主要内容
      </a>
      <header className="site-glass sticky top-0 z-20">
        <div className="mx-auto grid max-w-7xl grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-3 py-2 min-[360px]:px-4 sm:px-6 lg:grid-cols-[auto_1fr_minmax(0,11rem)] lg:gap-x-6">
          <NavLink ref={brand} to="/" className="col-start-1 row-start-1 flex min-h-11 w-fit items-center gap-2 font-bold tracking-tight text-violet-950">
            <img aria-hidden="true" src="./favicon.svg" className="size-9 rounded-xl" alt="" />
            <span>CPA PASS</span>
          </NavLink>
          <nav aria-label="主导航" className="relative col-span-2 row-start-2 flex min-w-0 flex-wrap gap-x-1 border-t border-violet-100 pt-1 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-4">
            {publicNavigation.map(([to, label]) => (
              <NavLink key={to} to={to} end className={navItemStyle}>{label}</NavLink>
            ))}
            {signedIn && <LearningNavigation />}
          </nav>
          <div className="col-start-2 row-start-1 min-w-0 justify-self-end lg:col-start-3">
            {signedIn ? (
              <NavLink to="/settings" aria-label={displayName ? `${displayName}，账号设置` : '账号设置'} className={({ isActive }) => `${navItemStyle({ isActive })} site-account-button max-w-36 gap-2 px-2 sm:max-w-44 sm:px-3`}>
                <AccountAvatar variant={avatarVariant} />
                <span className="truncate">{displayName ?? '账号设置'}</span>
              </NavLink>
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
      <main ref={main} id="main-content" tabIndex={-1} className="app-main mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>
      <SiteFooter onBackToTop={() => {
        brand.current?.focus({ preventScroll: true })
        window.scrollTo({ top: 0 })
      }} />
    </div>
  )
}

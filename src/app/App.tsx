import { lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'

import { AppShell } from '@/components/layout/app-shell.tsx'
import { PwaUpdatePrompt } from '@/components/pwa-update.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { AccountPanel, SyncStatus } from '@/features/auth/auth-components.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'
import { PublicHome } from '@/features/home/public-home.tsx'
import { Loading } from '@/components/ui/Loading.tsx'

const Workspace = lazy(async () => ({ default: (await import('@/features/learning/workspace.tsx')).Workspace }))
const NoticesPage = lazy(async () => ({ default: (await import('@/features/notices/notices-page.tsx')).NoticesPage }))
const AuthenticatedHome = lazy(async () => ({ default: (await import('@/features/home/authenticated-home.tsx')).AuthenticatedHome }))
const BankPage = lazy(async () => ({ default: (await import('@/features/bank/bank-page.tsx')).BankPage }))
const SessionPage = lazy(async () => ({ default: (await import('@/features/practice/session-page.tsx')).SessionPage }))
const SmartPracticePage = lazy(async () => ({ default: (await import('@/features/practice/smart-practice-page.tsx')).SmartPracticePage }))
const CaseListPage = lazy(async () => ({ default: (await import('@/features/cases/case-pages.tsx')).CaseListPage }))
const CaseDetailPage = lazy(async () => ({ default: (await import('@/features/cases/case-pages.tsx')).CaseDetailPage }))
const ReviewPage = lazy(async () => ({ default: (await import('@/features/review/review-page.tsx')).ReviewPage }))
const StatsPage = lazy(async () => ({ default: (await import('@/features/stats/stats-page.tsx')).StatsPage }))
const PlanPage = lazy(async () => ({ default: (await import('@/features/plan/plan-page.tsx')).PlanPage }))
const LearningCalendarPage = lazy(async () => ({ default: (await import('@/features/calendar/calendar-page.tsx')).LearningCalendarPage }))
const SettingsPage = lazy(async () => ({ default: (await import('@/features/settings/settings-page.tsx')).SettingsPage }))

function page(children: ReactNode) {
  return <Suspense fallback={<Loading label="正在加载页面" />}>{children}</Suspense>
}

function PersonalWorkspace() {
  const { status } = useAuth()
  const { pathname } = useLocation()
  if (status !== 'authenticated' && pathname !== '/review') {
    return (
      <div className="mx-auto max-w-lg py-8">
        <h1 className="mb-4 text-3xl font-bold text-violet-950">{pathname === '/settings' ? '个人中心' : '我的学习'}</h1>
        <Card><AccountPanel /></Card>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="empty:hidden text-sm text-slate-600"><SyncStatus /></div>
      <Outlet />
    </div>
  )
}

function NotFoundPage() {
  return (
    <section className="grid place-items-center py-12">
      <Empty title="页面不存在" description="你访问的地址没有对应页面，请返回首页。" action={<Button asChild><Link to="/">返回首页</Link></Button>} />
    </section>
  )
}

function HomePage() {
  const { status } = useAuth()
  return status === 'authenticated' ? page(<AuthenticatedHome />) : <PublicHome />
}

export function App() {
  return (
    <Routes>
      <Route element={<AppShell updatePrompt={<PwaUpdatePrompt />} />}>
        <Route index element={<HomePage />} />
        <Route path="notices" element={page(<NoticesPage />)} />
        <Route element={page(<Workspace />)}>
          <Route path="bank" element={page(<BankPage />)} />
          <Route path="exam" element={<Navigate replace to="/bank" />} />
          <Route path="practice" element={page(<SmartPracticePage />)} />
          <Route path="cases" element={page(<CaseListPage />)} />
          <Route path="cases/:caseId" element={page(<CaseDetailPage />)} />
          <Route path="session/:sessionId" element={page(<SessionPage />)} />
          <Route element={<PersonalWorkspace />}>
            <Route path="review" element={page(<ReviewPage />)} />
            <Route path="study" element={<Navigate replace to="/" />} />
            <Route path="stats" element={page(<StatsPage />)} />
            <Route path="plan" element={page(<PlanPage />)} />
            <Route path="calendar" element={page(<LearningCalendarPage />)} />
            <Route path="settings" element={page(<SettingsPage />)} />
          </Route>
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

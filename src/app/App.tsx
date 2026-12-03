import { lazy, Suspense, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Outlet, Route, Routes, useLocation } from 'react-router-dom'

import { AppShell } from '@/components/layout/app-shell.tsx'
import { PwaUpdatePrompt } from '@/components/pwa-update.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { LocalEventStore } from '@/data/local/event-store.ts'
import { AccountPanel, SyncStatus } from '@/features/auth/auth-components.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'
import { PublicHome } from '@/features/home/public-home.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { LearningProvider } from '@/features/learning/learning-provider.tsx'

const DashboardPage = lazy(async () => ({ default: (await import('@/features/home/dashboard-page.tsx')).DashboardPage }))
const BankPage = lazy(async () => ({ default: (await import('@/features/bank/bank-page.tsx')).BankPage }))
const ExamPage = lazy(async () => ({ default: (await import('@/features/exam/exam-page.tsx')).ExamPage }))
const SessionPage = lazy(async () => ({ default: (await import('@/features/practice/session-page.tsx')).SessionPage }))
const ReviewPage = lazy(async () => ({ default: (await import('@/features/review/review-page.tsx')).ReviewPage }))
const StatsPage = lazy(async () => ({ default: (await import('@/features/stats/stats-page.tsx')).StatsPage }))
const PlanPage = lazy(async () => ({ default: (await import('@/features/plan/plan-page.tsx')).PlanPage }))
const LearningCalendarPage = lazy(async () => ({ default: (await import('@/features/calendar/calendar-page.tsx')).LearningCalendarPage }))
const SettingsPage = lazy(async () => ({ default: (await import('@/features/settings/settings-page.tsx')).SettingsPage }))

function page(children: ReactNode) {
  return <Suspense fallback={<Loading label="正在加载页面" />}>{children}</Suspense>
}

function GuestWorkspace() {
  const [store, setStore] = useState<LocalEventStore | null>(null)
  const [error, setError] = useState<string>()
  useEffect(() => {
    let active = true
    const opening = LocalEventStore.open('4e55c12b-56af-4be2-97d5-2a5c376eb4fa', {
      databaseName: 'cpa-learning-guest',
      localOnly: true,
    })
    void opening.then((ready) => {
      if (active) setStore(ready)
    }).catch(() => {
      if (active) setError('无法打开访客存储，请检查浏览器是否允许使用本地数据。')
    })
    return () => {
      active = false
      void opening.then((ready) => ready.close()).catch(() => {})
    }
  }, [])

  return (
    <LearningProvider store={store} storeLoading={!store && !error} {...(error ? { storeError: error } : {})}>
      <AppShell updatePrompt={<PwaUpdatePrompt />} />
    </LearningProvider>
  )
}

function Workspace() {
  const auth = useAuth()
  if (auth.status !== 'authenticated') return <GuestWorkspace />
  return (
    <LearningProvider key={auth.userId} store={auth.store}>
      <AppShell updatePrompt={<PwaUpdatePrompt />} />
    </LearningProvider>
  )
}

function PersonalWorkspace() {
  const { status } = useAuth()
  const { pathname } = useLocation()
  if (status !== 'authenticated' && pathname !== '/review') {
    return (
      <div className="mx-auto max-w-lg py-8">
        <h1 className="mb-4 text-3xl font-bold text-violet-950">我的学习</h1>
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

export function App() {
  return (
    <Routes>
      <Route element={<Workspace />}>
        <Route index element={<PublicHome />} />
        <Route path="bank" element={page(<BankPage />)} />
        <Route path="exam" element={page(<ExamPage />)} />
        <Route path="session/:sessionId" element={page(<SessionPage />)} />
        <Route element={<PersonalWorkspace />}>
          <Route path="study" element={page(<DashboardPage />)} />
          <Route path="review" element={page(<ReviewPage />)} />
          <Route path="stats" element={page(<StatsPage />)} />
          <Route path="plan" element={page(<PlanPage />)} />
          <Route path="calendar" element={page(<LearningCalendarPage />)} />
          <Route path="settings" element={page(<SettingsPage />)} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

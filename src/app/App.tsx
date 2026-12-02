import { lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import { Link, Route, Routes } from 'react-router-dom'

import { AppShell } from '@/components/layout/app-shell.tsx'
import { PwaUpdatePrompt } from '@/components/pwa-update.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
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
const SettingsPage = lazy(async () => ({ default: (await import('@/features/settings/settings-page.tsx')).SettingsPage }))

function page(children: ReactNode) {
  return <Suspense fallback={<Loading label="正在加载页面" />}>{children}</Suspense>
}

function Workspace() {
  const auth = useAuth()
  if (auth.status !== 'authenticated') {
    return (
      <>
        <PwaUpdatePrompt />
        <PublicHome />
      </>
    )
  }
  return <LearningProvider><AppShell updatePrompt={<PwaUpdatePrompt />} /></LearningProvider>
}

function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center bg-violet-50/60 p-6">
      <Empty title="页面不存在" description="你访问的地址没有对应页面，请返回首页。" action={<Button asChild><Link to="/">返回首页</Link></Button>} />
    </main>
  )
}

export function App() {
  return (
    <Routes>
      <Route element={<Workspace />}>
        <Route index element={page(<DashboardPage />)} />
        <Route path="bank" element={page(<BankPage />)} />
        <Route path="exam" element={page(<ExamPage />)} />
        <Route path="session/:sessionId" element={page(<SessionPage />)} />
        <Route path="review" element={page(<ReviewPage />)} />
        <Route path="stats" element={page(<StatsPage />)} />
        <Route path="plan" element={page(<PlanPage />)} />
        <Route path="settings" element={page(<SettingsPage />)} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

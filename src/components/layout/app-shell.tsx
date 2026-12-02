import { NavLink, Outlet } from 'react-router-dom'
import type { ReactNode } from 'react'

import { Badge } from '@/components/ui/Badge.tsx'
import { SyncStatus } from '@/features/auth/auth-components.tsx'
import { useAppConfig } from '@/app/config.ts'

const navigation = [
  ['/', '学习台'],
  ['/bank', '题库'],
  ['/exam', '模拟考试'],
  ['/review', '复盘'],
  ['/stats', '统计'],
  ['/plan', '计划'],
  ['/settings', '设置'],
] as const

export function AppShell({ updatePrompt }: { updatePrompt?: ReactNode }) {
  const { isSupabaseConfigured } = useAppConfig()
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-violet-100 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <NavLink to="/" className="text-lg font-bold text-violet-950">CPA 学习空间</NavLink>
          <div className="flex items-center gap-2">
            <Badge variant={isSupabaseConfigured ? 'success' : 'warning'}>{isSupabaseConfigured ? '云端配置已就绪' : '云端同步未配置'}</Badge>
            <SyncStatus />
          </div>
        </div>
        <nav aria-label="主导航" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-2 pb-2 sm:px-4">
          {navigation.map(([to, label]) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) => `min-h-11 shrink-0 rounded-lg px-3 py-2.5 text-sm font-semibold ${isActive ? 'bg-violet-100 text-violet-900' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </header>
      {updatePrompt}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>
    </div>
  )
}

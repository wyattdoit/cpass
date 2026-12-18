import { SyncStatus } from '@/features/auth/auth-components.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'
import { LearningProvider } from '@/features/learning/learning-provider.tsx'
import { DashboardPage } from './dashboard-page.tsx'

export function AuthenticatedHome() {
  const auth = useAuth()
  return (
    <LearningProvider key={auth.userId} store={auth.store} requestAiGrade={auth.requestAiGrade} requestAiDiagnosis={auth.requestAiDiagnosis}>
      <div className="grid grid-cols-1 gap-5">
        <div className="empty:hidden text-sm text-slate-600"><SyncStatus /></div>
        <DashboardPage />
      </div>
    </LearningProvider>
  )
}

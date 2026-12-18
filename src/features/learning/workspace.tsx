import { useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'

import type { LocalEventStore } from '@/data/local/event-store.ts'
import { openGuestStore } from '@/data/local/guest-store.ts'
import { useAuth } from '@/features/auth/auth-context.ts'
import { LearningProvider } from './learning-provider.tsx'

function GuestWorkspace() {
  const [store, setStore] = useState<LocalEventStore | null>(null)
  const [error, setError] = useState<string>()

  useEffect(() => {
    let active = true
    const opening = openGuestStore()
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
    <LearningProvider store={store} storeLoading={!store && !error} storeError={error}>
      <Outlet />
    </LearningProvider>
  )
}

export function Workspace() {
  const auth = useAuth()
  if (auth.status !== 'authenticated') return <GuestWorkspace />

  return (
    <LearningProvider key={auth.userId} store={auth.store} requestAiGrade={auth.requestAiGrade} requestAiDiagnosis={auth.requestAiDiagnosis}>
      <Outlet />
    </LearningProvider>
  )
}

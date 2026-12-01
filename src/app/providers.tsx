import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { HashRouter } from 'react-router-dom'
import { AppConfigContext, readAppConfig } from '@/app/config'

export function AppProviders({ children }: { children: ReactNode }) {
  const config = useMemo(() => readAppConfig(), [])

  return (
    <AppConfigContext.Provider value={config}>
      <HashRouter>{children}</HashRouter>
    </AppConfigContext.Provider>
  )
}

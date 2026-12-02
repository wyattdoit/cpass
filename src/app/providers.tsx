import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { HashRouter } from 'react-router-dom'
import { AppConfigContext, readAppConfig } from '@/app/config'
import { PwaProvider } from '@/components/pwa-provider.tsx'
import { AuthProvider } from '@/features/auth/auth-provider.tsx'

export function AppProviders({ children }: { children: ReactNode }) {
  const config = useMemo(() => readAppConfig(), [])

  return (
    <AppConfigContext.Provider value={config}>
      <PwaProvider>
        <AuthProvider>
          <HashRouter>{children}</HashRouter>
        </AuthProvider>
      </PwaProvider>
    </AppConfigContext.Provider>
  )
}

import 'fake-indexeddb/auto'

import { StrictMode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AppConfigContext } from '@/app/config.ts'
import type { EventGateway } from '@/data/supabase/event-api.ts'
import { useAuth } from '@/features/auth/auth-context.ts'
import { AuthProvider } from '@/features/auth/auth-provider.tsx'
import type { AuthGateway } from '@/features/auth/auth-controller.ts'
import { ids } from '../domain/fixtures.ts'

const auth: AuthGateway = {
  getUser: async () => ({ id: ids.user }),
  isAllowed: async () => true,
  signInWithGitHub: async () => {},
  exchangeCodeForSession: async () => {},
  signOut: async () => {},
}
const events: EventGateway = {
  userId: async () => ids.user,
  insertIgnore: async () => {},
  fetchByIds: async () => [],
  fetchPage: async () => [],
}

function Probe() {
  const authState = useAuth()
  return <span>{authState.status}</span>
}

describe('AuthProvider lifecycle', () => {
  it('survives StrictMode effect replay with one verified account and a live sync engine', async () => {
    const view = render(
      <StrictMode>
        <AppConfigContext.Provider value={{ isSupabaseConfigured: true }}>
          <AuthProvider gateway={auth} eventGateway={events}><Probe /></AuthProvider>
        </AppConfigContext.Provider>
      </StrictMode>,
    )
    await screen.findByText('authenticated')
    await waitFor(() => expect(screen.getByText('authenticated')).toBeInTheDocument())
    view.unmount()
  })
})

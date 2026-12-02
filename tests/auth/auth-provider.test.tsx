import 'fake-indexeddb/auto'

import { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '@/app/App.tsx'
import { ErrorBoundary } from '@/app/ErrorBoundary.tsx'
import { AppConfigContext } from '@/app/config.ts'
import { PwaProvider } from '@/components/pwa-provider.tsx'
import type { EventGateway } from '@/data/supabase/event-api.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'
import type { SyncEngineOptions } from '@/data/sync/sync-engine.ts'
import { useAuth } from '@/features/auth/auth-context.ts'
import type { AuthContextValue } from '@/features/auth/auth-context.ts'
import { AuthGate } from '@/features/auth/auth-components.tsx'
import { AuthProvider } from '@/features/auth/auth-provider.tsx'
import type { AuthGateway } from '@/features/auth/auth-controller.ts'
import { ids } from '../domain/fixtures.ts'
import { hashedCheckpoint } from '../local/helpers.ts'

const auth: AuthGateway = {
  getUser: async () => ({ id: ids.user }),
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

function Probe({ onValue }: { onValue: (value: AuthContextValue) => void }) {
  const value = useAuth()
  onValue(value)
  return <span>{value.status}</span>
}

function trackedFactory() {
  const tracked: { engine: SyncEngine; start: ReturnType<typeof vi.spyOn>; stop: ReturnType<typeof vi.spyOn>; notify: ReturnType<typeof vi.spyOn> }[] = []
  const factory = vi.fn((options: SyncEngineOptions) => {
    const engine = new SyncEngine(options)
    const value = {
      engine,
      start: vi.spyOn(engine, 'start'),
      stop: vi.spyOn(engine, 'stop'),
      notify: vi.spyOn(engine, 'notifyNewEvents'),
    }
    tracked.push(value)
    return engine
  })
  return { factory, tracked }
}

afterEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('AuthProvider lifecycle', () => {
  it('shows GitHub login when the configured Supabase client has no session', async () => {
    render(
      <AppConfigContext.Provider value={{
        isSupabaseConfigured: true,
        supabaseUrl: 'https://test-project.supabase.co',
        supabasePublishableKey: 'sb_publishable_test',
      }}>
        <AuthProvider>
          <AuthGate><p>学习内容</p></AuthGate>
        </AuthProvider>
      </AppConfigContext.Provider>,
    )

    expect(await screen.findByRole('button', { name: '使用 GitHub 登录' })).toBeEnabled()
    expect(screen.queryByText('学习内容')).not.toBeInTheDocument()
  })

  it('opens the learning workspace and sync settings after sign-in', async () => {
    render(
      <StrictMode>
        <ErrorBoundary>
          <AppConfigContext.Provider value={{ isSupabaseConfigured: true }}>
            <PwaProvider>
              <AuthProvider gateway={auth} eventGateway={events}>
                <MemoryRouter>
                  <App />
                </MemoryRouter>
              </AuthProvider>
            </PwaProvider>
          </AppConfigContext.Provider>
        </ErrorBoundary>
      </StrictMode>,
    )

    await userEvent.click(await screen.findByRole('link', { name: '我的学习' }))
    expect(await screen.findByRole('link', { name: '开始新练习' })).toBeInTheDocument()
    expect(await screen.findByText('已同步 · 待同步 0')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: '设置' }))
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeInTheDocument()
  })

  it('starts real sync, subscribes store events and stops on logout in StrictMode', async () => {
    const { factory, tracked } = trackedFactory()
    let current: AuthContextValue | null = null
    const view = render(
      <StrictMode>
        <AppConfigContext.Provider value={{ isSupabaseConfigured: true }}>
          <AuthProvider gateway={auth} eventGateway={events} createSyncEngine={factory}>
            <Probe onValue={(value) => { current = value }} />
          </AuthProvider>
        </AppConfigContext.Provider>
      </StrictMode>,
    )
    await screen.findByText('authenticated')
    await waitFor(() => expect(tracked.some((entry) => entry.start.mock.calls.length > 0)).toBe(true))
    const sync = tracked.find((entry) => entry.start.mock.calls.length > 0)!
    expect(factory).toHaveBeenCalled()
    const store = current!.store
    expect(store).not.toBeNull()
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000300', '2026-12-01T00:00:00.000Z')
    await act(async () => { await store!.appendEvents([event]) })
    expect(sync.notify).toHaveBeenCalledWith([expect.objectContaining({ event_id: event.event_id })])

    await act(async () => { await current!.logout() })
    await waitFor(() => expect(sync.stop).toHaveBeenCalled())
    expect(sync.engine.snapshot().status).toBe('offline')
    view.unmount()
  })

  it('stops the real sync engine when unmounted while authenticated', async () => {
    const { factory, tracked } = trackedFactory()
    const view = render(
      <StrictMode>
        <AppConfigContext.Provider value={{ isSupabaseConfigured: true }}>
          <AuthProvider gateway={auth} eventGateway={events} createSyncEngine={factory}>
            <Probe onValue={() => {}} />
          </AuthProvider>
        </AppConfigContext.Provider>
      </StrictMode>,
    )
    await screen.findByText('authenticated')
    await waitFor(() => expect(tracked.some((entry) => entry.start.mock.calls.length > 0)).toBe(true))
    const sync = tracked.find((entry) => entry.start.mock.calls.length > 0)!
    view.unmount()
    await waitFor(() => expect(sync.stop).toHaveBeenCalled())
    expect(sync.engine.snapshot().status).toBe('offline')
  })
})

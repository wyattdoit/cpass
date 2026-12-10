import 'fake-indexeddb/auto'

import { AuthSessionMissingError } from '@supabase/supabase-js'
import { StrictMode } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '@/app/App.tsx'
import { ErrorBoundary } from '@/app/ErrorBoundary.tsx'
import { AppConfigContext } from '@/app/config.ts'
import { PwaProvider } from '@/components/pwa-provider.tsx'
import * as supabaseBrowser from '@/data/supabase/client.ts'
import type { EventGateway } from '@/data/supabase/event-api.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'
import type { SyncEngineOptions } from '@/data/sync/sync-engine.ts'
import { useAuth } from '@/features/auth/auth-context.ts'
import type { AuthContextValue } from '@/features/auth/auth-context.ts'
import { AuthGate } from '@/features/auth/auth-components.tsx'
import { AuthProvider } from '@/features/auth/auth-provider.tsx'
import type { AuthGateway } from '@/features/auth/auth-controller.ts'
import { ids } from '../domain/fixtures.ts'
import { FakeEventGateway } from '../sync/helpers.ts'
import { AuthController } from '@/features/auth/auth-controller.ts'
import { QuestionRepository } from '@/data/questions/repository.ts'
import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { testManifest } from '../learning/page-test-utils.ts'

const auth: AuthGateway = {
  getUser: async () => ({ id: ids.user }),
  updateDisplayName: async (id, displayName) => ({ id, displayName }),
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

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(() => {
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('AuthProvider lifecycle', () => {
  it('只给已验证且在线的非匿名账号提供 AI 功能', async () => {
    const config = {
      isSupabaseConfigured: true,
      supabaseUrl: 'https://test-project.supabase.co',
      supabasePublishableKey: 'sb_publishable_test',
    }
    const client = supabaseBrowser.createSupabaseBrowserClient({
      url: config.supabaseUrl,
      publishableKey: config.supabasePublishableKey,
    })!
    vi.spyOn(supabaseBrowser, 'createSupabaseBrowserClient').mockReturnValue(client)
    const getUser = vi.spyOn(client.auth, 'getUser').mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() })
    vi.spyOn(client.auth, 'signOut').mockResolvedValue({ error: null })
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const account = { id: ids.user, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' }
    let current!: AuthContextValue

    render(
      <AppConfigContext.Provider value={config}>
        <AuthProvider eventGateway={events}>
          <Probe onValue={(value) => { current = value }} />
        </AuthProvider>
      </AppConfigContext.Provider>,
    )

    await screen.findByText('signed_out')
    expect(current.requestAiGrade).toBeUndefined()
    expect(current.getAiGradingUsage).toBeUndefined()

    getUser.mockResolvedValue({ data: { user: { ...account, is_anonymous: true } }, error: null })
    await act(async () => { await current.retry() })
    expect(current.status).toBe('authenticated')
    expect(current.requestAiGrade).toBeUndefined()
    expect(current.getAiGradingUsage).toBeUndefined()

    getUser.mockResolvedValue({ data: { user: { ...account, is_anonymous: false } }, error: null })
    await act(async () => { await current.retry() })
    expect(current.requestAiGrade).toBeTypeOf('function')
    expect(current.getAiGradingUsage).toBeTypeOf('function')

    online.mockReturnValue(false)
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(current.requestAiGrade).toBeUndefined()
    expect(current.getAiGradingUsage).toBeUndefined()

    online.mockReturnValue(true)
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(current.requestAiGrade).toBeTypeOf('function')
    expect(current.getAiGradingUsage).toBeTypeOf('function')

    await act(async () => { await current.logout() })
    expect(current.status).toBe('signed_out')
    expect(current.requestAiGrade).toBeUndefined()
    expect(current.getAiGradingUsage).toBeUndefined()
  })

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

  it('uploads an offline session on reconnect and shows progress from the other device in the open dashboard', async () => {
    const seed = new AuthController({ gateway: auth })
    await seed.initialize()
    await seed.dispose()
    let online = false
    const offlineAuth = { ...auth, getUser: async () => {
      if (!online) throw new Error('offline')
      return auth.getUser()
    } }
    const gateway = new FakeEventGateway(ids.user)
    let current!: AuthContextValue
    const view = render(
      <AppConfigContext.Provider value={{ isSupabaseConfigured: true }}>
        <PwaProvider><AuthProvider gateway={offlineAuth} eventGateway={gateway}>
          <Probe onValue={(value) => { current = value }} />
          <MemoryRouter initialEntries={['/study']}><App /></MemoryRouter>
        </AuthProvider></PwaProvider>
      </AppConfigContext.Provider>,
    )
    await waitFor(() => expect(current.offline).toBe(true))
    const local = await hashedCheckpoint(crypto.randomUUID(), '2026-12-01T00:00:00.000Z', crypto.randomUUID())
    await act(async () => { await current.store!.appendEvents([local]) })
    online = true
    act(() => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(gateway.rows.has(local.event_id)).toBe(true))
    const other = await openStore()
    const otherEngine = new SyncEngine({ store: other, gateway })
    try {
      await otherEngine.syncNow()
      expect(await other.db.events.get(local.event_id)).toBeDefined()
      const remote = await hashedCheckpoint(crypto.randomUUID(), '2026-12-01T00:01:00.000Z', crypto.randomUUID())
      await other.appendEvents([remote])
      await otherEngine.syncNow()
      await act(async () => { await current.sync!.syncNow() })
      await waitFor(() => expect(screen.getAllByRole('link', { name: '继续' }).some(
        (link) => link.getAttribute('href') === `/session/${remote.aggregate_id}`,
      )).toBe(true))
    } finally {
      view.unmount()
      await otherEngine.stop()
    }
  })

  it('opens the learning workspace and sync settings after sign-in', async () => {
    vi.spyOn(QuestionRepository.prototype, 'getManifest').mockResolvedValue(testManifest)
    const userId = crypto.randomUUID()
    const app = (
      <StrictMode>
        <ErrorBoundary>
          <AppConfigContext.Provider value={{ isSupabaseConfigured: true }}>
            <PwaProvider>
              <AuthProvider gateway={{ ...auth, getUser: async () => ({ id: userId }) }} eventGateway={new FakeEventGateway(userId)}>
                <MemoryRouter>
                  <App />
                </MemoryRouter>
              </AuthProvider>
            </PwaProvider>
          </AppConfigContext.Provider>
        </ErrorBoundary>
      </StrictMode>
    )
    const view = render(app)

    const user = userEvent.setup()
    expect(await screen.findByRole('heading', { name: '选择目标科目' })).toBeInTheDocument()
    expect(await screen.findByText('已同步 · 待同步 0')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: '会计' }))
    await user.click(screen.getByRole('button', { name: '保存并开始' }))
    expect(await screen.findByRole('link', { name: '自由选题' })).toBeInTheDocument()
    const learning = await screen.findByText('学习中心', { selector: 'summary' })
    const menu = learning.closest('details')
    const navigation = within(screen.getByRole('navigation', { name: '主导航' }))
    expect(menu).not.toHaveAttribute('open')
    await user.click(learning)
    expect(menu).toHaveAttribute('open')
    await user.click(navigation.getByRole('link', { name: '计划' }))
    expect(menu).not.toHaveAttribute('open')
    expect(await screen.findByRole('heading', { name: '学习计划', level: 1 })).toBeInTheDocument()
    await user.click(navigation.getByRole('link', { name: '首页' }))
    expect(await screen.findByRole('link', { name: '自由选题' })).toBeInTheDocument()
    await user.click(learning)
    for (const label of ['错题集', '统计', '计划']) {
      expect(navigation.getByRole('link', { name: label })).toBeInTheDocument()
    }
    const calendar = navigation.getByRole('link', { name: '日历' })
    await user.click(calendar)
    const calendarHeading = await screen.findByRole('heading', { name: '学习日历', level: 1 })
    expect(menu).not.toHaveAttribute('open')
    expect(learning).toHaveClass('site-nav-link-active')
    await user.click(learning)
    expect(calendar).toHaveAttribute('aria-current', 'page')
    calendar.focus()
    await user.keyboard('{Escape}')
    expect(menu).not.toHaveAttribute('open')
    expect(learning).toHaveFocus()
    await user.click(learning)
    await user.click(calendarHeading)
    expect(menu).not.toHaveAttribute('open')
    const header = within(screen.getByRole('banner'))
    const accountLink = header.getByRole('link', { name: '个人中心' })
    await user.click(accountLink)
    expect(await screen.findByRole('heading', { name: '个人中心', level: 1 })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '换个头像' }))
    const picker = within(screen.getByRole('dialog', { name: '选择头像' }))
    expect(picker.getByRole('button', { name: '猫咪 1' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(picker.getByRole('button', { name: '狗狗 1' }))
    expect(accountLink.querySelector('img')).toHaveAttribute('src', expect.stringMatching(/\/avatars\/scout\.png$/))
    await user.type(screen.getByRole('textbox', { name: '用户名' }), '备考同学')
    await user.click(screen.getByRole('button', { name: '保存用户名' }))
    expect(await header.findByRole('link', { name: '备考同学，个人中心' })).toBeVisible()
    view.unmount()
    render(app)
    expect((await screen.findByRole('link', { name: /个人中心/ })).querySelector('img')).toHaveAttribute('src', expect.stringMatching(/\/avatars\/scout\.png$/))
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

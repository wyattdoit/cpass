import 'fake-indexeddb/auto'

import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '@/app/App'
import { AppProviders } from '@/app/providers'
import { PwaContext } from '@/app/pwa-context.ts'
import { LocalEventStore } from '@/data/local/event-store.ts'
import type { OutboxRecord } from '@/data/local/schema.ts'
import { ids } from './domain/fixtures.ts'
import { hashedCheckpoint, openStore } from './local/helpers.ts'

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

function renderApp(route = '/', app = <App />) {
  window.history.replaceState(null, '', `#${route}`)
  return render(
    <AppProviders>
      {app}
    </AppProviders>,
  )
}

describe('应用壳', () => {
  it('展示中文产品介绍和未配置云端服务的明确状态', async () => {
    renderApp()

    expect(await screen.findByRole('heading', { name: 'CPA PASS' })).toBeInTheDocument()
    expect(screen.queryByText('云端同步未配置')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByRole('heading', { name: '云端同步未配置' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '使用 GitHub 登录' })).not.toBeInTheDocument()
  })

  it('有进行中的练习和待同步事件时也允许强制更新', async () => {
    const updateServiceWorker = vi.fn(async () => {})
    const store = await openStore({ localOnly: true })
    const now = new Date().toISOString()
    await store.appendEvents([await hashedCheckpoint('10000000-0000-4000-8000-000000000020', now)])
    expect((await store.getProjection())?.sessions[ids.session]?.status).toBe('active')
    vi.spyOn(store, 'getProjection')
    const pending: OutboxRecord = {
      owner_user_id: store.ownerUserId,
      event_id: '10000000-0000-4000-8000-000000000055',
      aggregate_id: '10000000-0000-4000-8000-000000000004',
      event_type: 'attempt.submitted',
      status: 'pending', lease_token: null, leased_at: null, attempts: 0,
      active: false, priority: 'normal',
      created_at: '2026-12-02T00:00:00.000Z', updated_at: '2026-12-02T00:00:00.000Z',
    }
    vi.spyOn(store, 'listOutbox').mockResolvedValue([pending])
    vi.spyOn(LocalEventStore, 'open').mockResolvedValue(store)
    await act(async () => {
      renderApp('/study', (
        <PwaContext.Provider value={{ needed: true, setNeeded: vi.fn(), updateServiceWorker }}>
          <App />
        </PwaContext.Provider>
      ))
    })
    await vi.waitFor(() => expect(store.getProjection).toHaveBeenCalled())

    await userEvent.click(screen.getByRole('button', { name: '强制更新' }))
    expect(updateServiceWorker).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('全站显示 CPA PASS 开发页脚', () => {
    renderApp()
    expect(screen.getByRole('contentinfo')).toHaveTextContent('cpa.sde.run 开发提供')
    expect(screen.getByRole('link', { name: 'cpa.sde.run' })).toHaveAttribute('href', 'https://cpa.sde.run')
  })

  it('未知路由显示可返回首页的错误状态', async () => {
    renderApp('/missing')
    const user = userEvent.setup()

    expect(screen.getByRole('heading', { name: '页面不存在' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '返回首页' }))
    expect(await screen.findByRole('heading', { name: 'CPA PASS' })).toBeInTheDocument()
  })
})

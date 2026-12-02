import 'fake-indexeddb/auto'

import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '@/app/App'
import { AppProviders } from '@/app/providers'
import { PwaContext } from '@/app/pwa-context.ts'
import { LocalEventStore } from '@/data/local/event-store.ts'
import type { Projection } from '@/domain/projection.ts'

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

    expect(screen.getByRole('heading', { name: 'CPA 学习空间' })).toBeInTheDocument()
    expect(screen.queryByText('云端同步未配置')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(await screen.findByRole('heading', { name: '云端同步未配置' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '使用 GitHub 登录' })).not.toBeInTheDocument()
  })

  it('未登录时也能确认应用更新', async () => {
    const updateServiceWorker = vi.fn(async () => {})
    const store = {
      localOnly: true,
      getAllEvents: vi.fn(async () => []),
      getProjection: vi.fn(async () => ({ sessions: {} }) as Projection),
      listOutbox: vi.fn(async () => []),
      onNewEvents: vi.fn(() => () => {}),
      close: vi.fn(async () => {}),
    }
    vi.spyOn(LocalEventStore, 'open').mockResolvedValue(store as unknown as LocalEventStore)
    await act(async () => {
      renderApp('/', (
        <PwaContext.Provider value={{ needed: true, setNeeded: vi.fn(), updateServiceWorker }}>
          <App />
        </PwaContext.Provider>
      ))
    })
    await vi.waitFor(() => expect(store.getProjection).toHaveBeenCalled())

    await userEvent.click(screen.getByRole('button', { name: '确认更新' }))
    await vi.waitFor(() => expect(updateServiceWorker).toHaveBeenCalledWith(false), { timeout: 2000 })
  })

  it('未知路由显示可返回首页的错误状态', async () => {
    renderApp('/missing')
    const user = userEvent.setup()

    expect(screen.getByRole('heading', { name: '页面不存在' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '返回首页' }))
    expect(screen.getByRole('heading', { name: 'CPA 学习空间' })).toBeInTheDocument()
  })
})

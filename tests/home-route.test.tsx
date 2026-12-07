import 'fake-indexeddb/auto'

import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { App } from '@/app/App.tsx'
import { AppConfigContext, readAppConfig } from '@/app/config.ts'
import { PwaContext } from '@/app/pwa-context.ts'
import { QuestionRepository } from '@/data/questions/repository.ts'
import type { LocalEventStore } from '@/data/local/event-store.ts'
import { ids } from './domain/fixtures.ts'
import { openStore } from './local/helpers.ts'
import { testManifest } from './learning/page-test-utils.ts'

const auth = {
  status: 'authenticated',
  userId: ids.user as string | null,
  store: null as LocalEventStore | null,
  displayName: '测试学员',
  avatar: 'ada',
  sync: null,
  error: null as string | null,
  offline: true,
}

vi.mock('@/features/auth/auth-context.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/auth/auth-context.ts')>()
  return { ...actual, useAuth: () => auth }
})

function renderRoute(route: string) {
  return render(
    <AppConfigContext.Provider value={readAppConfig()}>
      <MemoryRouter initialEntries={[route]}>
      <PwaContext.Provider value={{ needed: false, setNeeded: vi.fn(), updateServiceWorker: vi.fn() }}>
        <App />
      </PwaContext.Provider>
      </MemoryRouter>
    </AppConfigContext.Provider>,
  )
}

describe('个人首页路由', () => {
  beforeEach(async () => {
    auth.status = 'authenticated'
    auth.userId = ids.user
    auth.store = await openStore({ localOnly: true })
    vi.spyOn(QuestionRepository.prototype, 'getManifest').mockResolvedValue(testManifest)
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(['/', '/study'])('登录后 %s 显示个人首页而不是公共首页', async (route) => {
    renderRoute(route)

    expect(await screen.findByRole('heading', { name: '选择目标科目' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'CPA PASS' })).not.toBeInTheDocument()
  })

  it('未登录的旧 study 链接仍显示登录面板', async () => {
    auth.status = 'signed_out'
    auth.userId = null
    auth.store = null
    auth.error = '云端同步未配置'
    renderRoute('/study')

    expect(await screen.findByRole('heading', { name: '我的学习' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: '云端同步未配置' })).toBeInTheDocument()
  })
})

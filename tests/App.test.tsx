import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '@/app/App'
import { AppProviders } from '@/app/providers'

function renderApp(route = '/') {
  window.history.replaceState(null, '', `#${route}`)
  return render(
    <AppProviders>
      <App />
    </AppProviders>,
  )
}

describe('应用壳', () => {
  it('展示中文产品介绍和未配置云端服务的明确状态', () => {
    renderApp()

    expect(screen.getByRole('heading', { name: 'CPA 学习空间' })).toBeInTheDocument()
    expect(screen.getByText('云端同步未配置')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /登录/ })).not.toBeInTheDocument()
  })

  it('未知路由显示可返回首页的错误状态', async () => {
    renderApp('/missing')
    const user = userEvent.setup()

    expect(screen.getByRole('heading', { name: '页面不存在' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '返回首页' }))
    expect(screen.getByRole('heading', { name: 'CPA 学习空间' })).toBeInTheDocument()
  })
})

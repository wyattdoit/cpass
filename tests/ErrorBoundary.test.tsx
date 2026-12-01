import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ErrorBoundary } from '@/app/ErrorBoundary'

let shouldThrow = true

function BrokenView() {
  if (shouldThrow) {
    throw new Error('测试渲染错误')
  }
  return <h1>恢复成功</h1>
}

describe('错误边界', () => {
  it('捕获渲染错误并提供中文重试操作', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const user = userEvent.setup()
    render(
      <ErrorBoundary>
        <BrokenView />
      </ErrorBoundary>,
    )

    expect(screen.getByRole('heading', { name: '页面暂时无法显示' })).toBeInTheDocument()
    expect(errorSpy).toHaveBeenCalled()
    shouldThrow = false
    await user.click(screen.getByRole('button', { name: '重新加载' }))
    expect(screen.getByRole('heading', { name: '恢复成功' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '页面暂时无法显示' })).not.toBeInTheDocument()
  })
})

import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Button, Dialog, Drawer, Input, Progress } from '@/components/ui'

function DialogExample() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>打开说明</Button>
      <button type="button">面板外按钮</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="使用说明">
        对话框正文
        <button type="button">末尾可见操作</button>
        <button type="button" hidden>隐藏操作</button>
        <button type="button" style={{ display: 'none' }}>无显示操作</button>
      </Dialog>
    </>
  )
}

describe('通用交互组件', () => {
  it('按钮触发行为，输入框通过中文标签和错误说明关联', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <>
        <Button onClick={onClick}>保存设置</Button>
        <Input id="goal" label="每日目标" error="请输入每日目标" />
      </>,
    )

    await user.click(screen.getByRole('button', { name: '保存设置' }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(screen.getByLabelText('每日目标')).toHaveAccessibleDescription('请输入每日目标')
    expect(screen.getByRole('alert')).toHaveTextContent('请输入每日目标')
  })

  it('asChild 克隆合法元素并转发事件、ARIA、data 属性和合并样式', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <Button asChild variant="secondary" className="extra-class" onClick={onClick} aria-label="打开设置" data-testid="settings-link">
        <a href="#settings" className="child-class">设置</a>
      </Button>,
    )

    const link = screen.getByRole('link', { name: '打开设置' })
    expect(link).toHaveAttribute('data-testid', 'settings-link')
    expect(link).toHaveClass('extra-class', 'child-class')
    await user.click(link)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('disabled asChild 链接暴露禁用语义并阻止点击', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    render(
      <Button asChild disabled onClick={onClick}>
        <a href="#forbidden">不可进入</a>
      </Button>,
    )

    const link = screen.getByRole('link', { name: '不可进入' })
    expect(link).toHaveAttribute('aria-disabled', 'true')
    expect(link).toHaveAttribute('tabindex', '-1')
    await user.click(link)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('对话框具有可访问名称，并可按 Escape 关闭', async () => {
    const user = userEvent.setup()
    render(<DialogExample />)

    await user.click(screen.getByRole('button', { name: '打开说明' }))
    expect(screen.getByRole('dialog', { name: '使用说明' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '打开说明' })).toHaveFocus()
  })

  it('Tab 只在可见控件间循环，跳过 hidden 和 display:none', async () => {
    const user = userEvent.setup()
    render(<DialogExample />)
    await user.click(screen.getByRole('button', { name: '打开说明' }))

    const close = screen.getByRole('button', { name: '关闭对话框' })
    const last = screen.getByRole('button', { name: '末尾可见操作' })
    expect(close).toHaveFocus()
    await user.tab({ shift: true })
    expect(last).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus()
  })

  it('打开时隔离背景并捕获面板外焦点，关闭后完整恢复', async () => {
    const user = userEvent.setup()
    const { container } = render(<DialogExample />)
    const trigger = screen.getByRole('button', { name: '打开说明' })
    const outside = screen.getByRole('button', { name: '面板外按钮' })
    await user.click(trigger)

    expect(container).toHaveAttribute('inert')
    expect(container).toHaveAttribute('aria-hidden', 'true')
    outside.focus()
    expect(screen.getByRole('button', { name: '关闭对话框' })).toHaveFocus()

    await user.keyboard('{Escape}')
    expect(container).not.toHaveAttribute('inert')
    expect(container).not.toHaveAttribute('aria-hidden')
    expect(trigger).toHaveFocus()
  })

  it('抽屉与进度提供语义名称', () => {
    render(
      <>
        <Drawer open title="答题卡" onClose={() => undefined}>抽屉正文</Drawer>
        <Progress value={25} label="今日进度" />
      </>,
    )

    expect(screen.getByRole('dialog', { name: '答题卡' })).toBeInTheDocument()
    const overlay = screen.getByRole('dialog', { name: '答题卡' }).parentElement
    expect(overlay).toHaveClass('p-0')
    expect(overlay).not.toHaveClass('p-4')
    expect(screen.getByRole('progressbar', { name: '今日进度', hidden: true })).toHaveAttribute('aria-valuenow', '25')
  })
})

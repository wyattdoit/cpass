import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import { AuthContext } from '@/features/auth/auth-context.ts'
import type { AuthContextValue } from '@/features/auth/auth-context.ts'
import { BackupService } from '@/data/local/backup.ts'
import type { LocalEventStore } from '@/data/local/event-store.ts'
import type { QuestionDownloads } from '@/data/questions/downloads.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { SettingsPage } from '@/features/settings/settings-page.tsx'
import { createLearningValue } from './page-test-utils.ts'

function renderSettings(sync: AuthContextValue['sync'] = null, initialEntry = '/settings', authOverrides: Partial<AuthContextValue> = {}) {
  const store = {
    identity: vi.fn(async () => ({ device_id: 'device-test' })),
    listOutbox: vi.fn(async () => []),
  } as unknown as LocalEventStore
  const downloads = { isDownloaded: vi.fn(async () => false) } as unknown as QuestionDownloads
  const learning = createLearningValue({ store, downloads })
  const logout = vi.fn()
  const saveDisplayName = vi.fn(async () => {})
  const selectAvatar = vi.fn()
  const auth: AuthContextValue = {
    status: 'authenticated', userId: 'user-test', offline: false, error: null,
    store, sync, login: vi.fn(), logout, retry: vi.fn(), avatar: 'miso', selectAvatar, saveDisplayName, ...authOverrides,
  }
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthContext.Provider value={auth}>
        <LearningContext.Provider value={learning}><SettingsPage /></LearningContext.Provider>
      </AuthContext.Provider>
    </MemoryRouter>,
  )
  return { logout, selectAvatar, saveDisplayName }
}

describe('个人中心', () => {
  it('提供学习偏好分类且保留账号分类为默认页', async () => {
    const user = userEvent.setup()
    renderSettings(null, '/settings?section=preferences')
    const menu = within(screen.getByRole('navigation', { name: '个人中心分类' }))
    expect(menu.getByRole('link', { name: '学习偏好' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { name: '默认练习设置' })).toBeVisible()
    await user.click(menu.getByRole('link', { name: '账号与同步' }))
    expect(screen.getByRole('heading', { name: '个人资料' })).toBeVisible()
  })

  it('匿名会话不显示 AI 用量入口', () => {
    renderSettings(null, '/settings', { isAnonymous: true })
    expect(screen.queryByRole('heading', { name: 'AI 使用次数' })).not.toBeInTheDocument()
  })

  it('在当前账号设置登录用户名和密码，成功后清除密码', async () => {
    const user = userEvent.setup()
    const savePassword = vi.fn().mockResolvedValue(undefined)
    const { saveDisplayName } = renderSettings(null, '/settings', { loginUsername: 'student', savePassword })
    const username = screen.getByLabelText('登录用户名')
    const password = screen.getByLabelText('新密码', { exact: true })
    const confirm = screen.getByLabelText('确认新密码')

    expect(username).toHaveValue('student')
    await user.clear(username)
    await user.type(username, 'new-student')
    await user.type(password, 'example123')
    await user.type(confirm, 'example123')
    await user.click(screen.getByRole('button', { name: '保存登录设置' }))

    expect(savePassword).toHaveBeenCalledWith('new-student', 'example123')
    expect(saveDisplayName).not.toHaveBeenCalled()
    expect(await screen.findByText('登录设置已保存。')).toBeVisible()
    expect(password).toHaveValue('')
    expect(confirm).toHaveValue('')
  })

  it('展示当前账号的今日和累计 AI 用量，并在重新打开账号分类时更新', async () => {
    const user = userEvent.setup()
    const getAiGradingUsage = vi.fn(async () => ({ todayUsed: 4, totalUsed: 12 }))
    renderSettings(null, '/settings?section=data', { getAiGradingUsage })

    expect(screen.getByRole('heading', { name: '个人中心', level: 1 })).toBeVisible()
    expect(getAiGradingUsage).not.toHaveBeenCalled()
    const menu = within(screen.getByRole('navigation', { name: '个人中心分类' }))
    await user.click(menu.getByRole('link', { name: '账号与同步' }))
    expect(await screen.findByText('4 次')).toBeVisible()
    expect(screen.getByText('12 次')).toBeVisible()

    await user.click(menu.getByRole('link', { name: '学习数据' }))
    getAiGradingUsage.mockResolvedValue({ todayUsed: 5, totalUsed: 13 })
    await user.click(menu.getByRole('link', { name: '账号与同步' }))
    expect(await screen.findByText('5 次')).toBeVisible()
    expect(screen.getByText('13 次')).toBeVisible()
  })

  it('离线时提示联网查看 AI 用量', () => {
    const getAiGradingUsage = vi.fn()
    renderSettings(null, '/settings', { offline: true, getAiGradingUsage })
    expect(screen.getByText('联网后可查看 AI 使用次数。')).toBeVisible()
    expect(getAiGradingUsage).not.toHaveBeenCalled()
  })

  it('可保存用户名，换头像时无需保存账号资料', async () => {
    const user = userEvent.setup()
    const { selectAvatar, saveDisplayName } = renderSettings()
    const trigger = screen.getByRole('button', { name: '换个头像' })
    await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
    expect(selectAvatar).not.toHaveBeenCalled()
    await user.click(trigger)
    const picker = within(screen.getByRole('dialog', { name: '选择头像' }))
    expect(picker.getAllByRole('button', { name: /^(猫咪|狗狗|像素人物) \d$/ })).toHaveLength(12)
    await user.click(picker.getByRole('button', { name: '像素人物 1' }))
    expect(selectAvatar).toHaveBeenCalledWith('ada')
    expect(trigger).toHaveFocus()
    expect(saveDisplayName).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('用户名'), '备考同学')
    await user.click(screen.getByRole('button', { name: '保存用户名' }))
    expect(saveDisplayName).toHaveBeenCalledWith('备考同学')
    expect(await screen.findByText('用户名已保存')).toBeVisible()
  })

  it('按分类显示个人中心，并在切换后保留已选的备份文件', async () => {
    const user = userEvent.setup()
    renderSettings()
    const menu = within(screen.getByRole('navigation', { name: '个人中心分类' }))
    expect(menu.getByRole('link', { name: '账号与同步' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '立即同步' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '下载当前题库' })).toBeNull()

    await user.click(menu.getByRole('link', { name: '学习数据' }))
    expect(screen.getByRole('heading', { name: '备份与恢复' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '立即同步' })).toBeNull()
    const file = new File(['{}'], 'backup.json', { type: 'application/json' })
    await user.upload(screen.getByLabelText('选择备份文件'), file)

    await user.click(menu.getByRole('link', { name: '离线题库' }))
    expect(screen.getByRole('button', { name: '下载当前题库' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '清理本机数据' })).toBeNull()
    await user.click(menu.getByRole('link', { name: '学习数据' }))
    expect(screen.getByRole('button', { name: '检查备份' })).toBeEnabled()
    expect(screen.getByLabelText<HTMLInputElement>('选择备份文件').files?.item(0)).toBe(file)
  })

  it('可从链接直接打开离线题库分类', () => {
    renderSettings(null, '/settings?section=offline')
    const menu = within(screen.getByRole('navigation', { name: '个人中心分类' }))
    expect(menu.getByRole('link', { name: '离线题库' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { name: '题库离线下载' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '立即同步' })).toBeNull()
  })

  it.each([
    ['needs_attention', 0, '存在冲突'],
    ['synced', 2, '仍有 2 条记录待同步'],
  ] as const)('手动同步返回 %s / %i 时给出实际结果', async (status, pending, expected) => {
    const snapshot = { status, pending, error: status === 'needs_attention' ? '存在冲突' : null }
    const sync = {
      snapshot: () => snapshot,
      subscribe: () => () => {},
      syncNow: vi.fn(async () => {}),
    } as unknown as NonNullable<AuthContextValue['sync']>
    renderSettings(sync)
    await userEvent.click(screen.getByRole('button', { name: '立即同步' }))
    await waitFor(() => expect(sync.syncNow).toHaveBeenCalledWith('manual'))
    await waitFor(() => expect(screen.getAllByText(expected).length).toBe(status === 'needs_attention' ? 2 : 1))
    expect(screen.queryByText('同步已完成')).not.toBeInTheDocument()
  })

  it('退出账号先说明数据保留策略，并允许取消', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false)
    const { logout } = renderSettings()

    await user.click(screen.getByRole('button', { name: '退出此设备' }))
    const dialog = await screen.findByRole('dialog', { name: '退出学习账号' })
    expect(dialog).toHaveTextContent('保留本机学习数据')
    expect(confirm).not.toHaveBeenCalled()
    expect(logout).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '退出此设备' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认退出' }))
    await waitFor(() => expect(logout).toHaveBeenCalledOnce())
  })
  it('清理本机数据使用可访问确认框，取消不会清理', async () => {
    const user = userEvent.setup()
    const clear = vi.spyOn(BackupService.prototype, 'clearLocalData').mockResolvedValue()
    const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false)
    renderSettings()

    await waitFor(() => expect(screen.getByText(/device-test/)).toBeInTheDocument())
    await user.click(screen.getByRole('link', { name: '学习数据' }))
    await user.click(screen.getByRole('button', { name: '清理本机数据' }))
    expect(await screen.findByRole('dialog', { name: '清理本机学习数据' })).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(clear).not.toHaveBeenCalled()
  })
})

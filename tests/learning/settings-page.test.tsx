import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AuthContext } from '@/features/auth/auth-context.ts'
import type { AuthContextValue } from '@/features/auth/auth-context.ts'
import { BackupService } from '@/data/local/backup.ts'
import type { LocalEventStore } from '@/data/local/event-store.ts'
import type { QuestionDownloads } from '@/data/questions/downloads.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { SettingsPage } from '@/features/settings/settings-page.tsx'
import { createLearningValue } from './page-test-utils.ts'

function renderSettings(sync: AuthContextValue['sync'] = null) {
  const store = {
    identity: vi.fn(async () => ({ device_id: 'device-test' })),
    listOutbox: vi.fn(async () => []),
  } as unknown as LocalEventStore
  const downloads = { isDownloaded: vi.fn(async () => false) } as unknown as QuestionDownloads
  const learning = createLearningValue({ store, downloads })
  const logout = vi.fn()
  const auth: AuthContextValue = {
    status: 'authenticated', userId: 'user-test', offline: false, error: null,
    store, sync, login: vi.fn(), logout, retry: vi.fn(),
  }
  render(
    <AuthContext.Provider value={auth}>
      <LearningContext.Provider value={learning}><SettingsPage /></LearningContext.Provider>
    </AuthContext.Provider>,
  )
  return { logout }
}

describe('设置页面', () => {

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
    await user.click(screen.getByRole('button', { name: '清理本机数据' }))
    expect(await screen.findByRole('dialog', { name: '清理本机学习数据' })).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(clear).not.toHaveBeenCalled()
  })
})

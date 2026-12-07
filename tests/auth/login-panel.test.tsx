import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { LoginPanel } from '@/features/auth/auth-components.tsx'
import { AuthContext } from '@/features/auth/auth-context.ts'
import type { AuthContextValue } from '@/features/auth/auth-context.ts'

function renderLogin(overrides: Partial<AuthContextValue>) {
  const auth: AuthContextValue = {
    status: 'signed_out',
    userId: null,
    offline: false,
    error: null,
    store: null,
    sync: null,
    avatar: 'miso',
    login: vi.fn(),
    logout: vi.fn(),
    retry: vi.fn(),
    saveDisplayName: vi.fn(),
    selectAvatar: vi.fn(),
    ...overrides,
  }
  render(<AuthContext.Provider value={auth}><LoginPanel /></AuthContext.Provider>)
}

it('提交用户名和密码登录，失败后清除密码并保留用户名', async () => {
  const user = userEvent.setup()
  const signInWithPassword = vi.fn().mockRejectedValue(new Error('用户名或密码不正确。'))
  renderLogin({ signInWithPassword, signUpWithPassword: vi.fn() })

  const username = screen.getByLabelText('登录用户名')
  const password = screen.getByLabelText('密码', { exact: true })
  await user.type(username, 'student')
  await user.type(password, 'example123')
  await user.click(screen.getByRole('button', { name: '登录' }))

  expect(signInWithPassword).toHaveBeenCalledWith('student', 'example123')
  expect(await screen.findByRole('alert')).toHaveTextContent('用户名或密码不正确。')
  expect(username).toHaveValue('student')
  expect(password).toHaveValue('')
  expect(screen.getByRole('button', { name: '使用 GitHub 登录' })).toBeEnabled()
})

it('注册时只提交答案正确且确认密码一致的表单', async () => {
  const user = userEvent.setup()
  const signUpWithPassword = vi.fn().mockResolvedValue(undefined)
  renderLogin({ signInWithPassword: vi.fn(), signUpWithPassword })

  await user.click(screen.getByRole('button', { name: '注册账号' }))
  await user.type(screen.getByLabelText('登录用户名'), '备考同学')
  await user.type(screen.getByLabelText('密码', { exact: true }), 'example123')
  await user.type(screen.getByLabelText('确认密码'), 'example123')
  const question = screen.getByText(/计算 \d+ \+ \d+/)
  const [left, right] = question.textContent!.match(/\d+/g)!.map(Number)
  const captcha = screen.getByLabelText('验证码')
  await user.type(captcha, String(left! + right! + 1))
  await user.click(screen.getByRole('button', { name: '注册' }))

  expect(screen.getByRole('alert')).toHaveTextContent('验证码答案不正确')
  expect(signUpWithPassword).not.toHaveBeenCalled()

  await user.clear(captcha)
  await user.type(captcha, String(left! + right!))
  await user.click(screen.getByRole('button', { name: '注册' }))
  expect(signUpWithPassword).toHaveBeenCalledWith('备考同学', 'example123')
})

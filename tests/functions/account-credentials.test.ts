// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { accountCredentials, CredentialError } from '../../supabase/functions/account-credentials/handler.ts'

const tokens = { access_token: 'access-token', refresh_token: 'refresh-token' }

function dependencies() {
  return {
    findEmail: vi.fn<(username: string) => Promise<string | null>>().mockResolvedValue('account@example.test'),
    reserveRegistration: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    createAccount: vi.fn<(username: string, password: string) => Promise<string>>().mockResolvedValue('new@example.test'),
    signIn: vi.fn<(email: string, password: string) => Promise<typeof tokens>>().mockResolvedValue(tokens),
    setPassword: vi.fn<(token: string, username: string, password: string) => Promise<void>>().mockResolvedValue(undefined),
  }
}

function request(action: string, username = '  Cpa_备考  ', password = 'safe password', token?: string) {
  return new Request('https://project.supabase.co/functions/v1/account-credentials', {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: JSON.stringify({ action, username, password }),
  })
}

describe('用户名登录接口', () => {
  it('规范化登录用户名，只返回会话凭证', async () => {
    const deps = dependencies()
    const response = await accountCredentials(request('sign-in'), deps)

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    await expect(response.json()).resolves.toEqual(tokens)
    expect(deps.findEmail).toHaveBeenCalledWith('cpa_备考')
    expect(deps.signIn).toHaveBeenCalledWith('account@example.test', 'safe password')
  })

  it('先预留注册额度，再创建账号和会话', async () => {
    const deps = dependencies()
    const response = await accountCredentials(request('sign-up'), deps)

    expect(response.status).toBe(200)
    expect(deps.reserveRegistration).toHaveBeenCalledBefore(deps.createAccount)
    expect(deps.createAccount).toHaveBeenCalledWith('cpa_备考', 'safe password')
    expect(deps.signIn).toHaveBeenCalledWith('new@example.test', 'safe password')
  })

  it('注册限流生效时不创建账号', async () => {
    const deps = dependencies()
    deps.reserveRegistration.mockResolvedValue(false)
    expect((await accountCredentials(request('sign-up'), deps)).status).toBe(429)
    expect(deps.createAccount).not.toHaveBeenCalled()
  })

  it('注册成功但会话创建失败时提示直接登录', async () => {
    const deps = dependencies()
    deps.signIn.mockRejectedValue(new Error('network error'))
    const response = await accountCredentials(request('sign-up'), deps)
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({ message: '账号已创建，请使用用户名和密码登录。' })
  })

  it('设置密码只接受登录凭证', async () => {
    const deps = dependencies()
    expect((await accountCredentials(request('set-password'), deps)).status).toBe(401)
    expect(deps.setPassword).not.toHaveBeenCalled()

    deps.setPassword.mockRejectedValueOnce(new CredentialError(401, '请先登录。'))
    expect((await accountCredentials(request('set-password', 'valid_name', 'safe password', 'bad-token'), deps)).status).toBe(401)

    const response = await accountCredentials(request('set-password', 'valid_name', 'safe password', 'valid-token'), deps)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ username: 'valid_name' })
    expect(deps.setPassword).toHaveBeenLastCalledWith('valid-token', 'valid_name', 'safe password')
  })

  it.each([
    ['sign-up', 'not an email@example.test', 'safe password'],
    ['sign-up', 'valid_name', '1234567'],
    ['set-password', 'valid_name', '会'.repeat(25)],
  ])('拒绝无效输入（%s）', async (action, username, password) => {
    const deps = dependencies()
    expect((await accountCredentials(request(action, username, password), deps)).status).toBe(400)
    expect(deps.reserveRegistration).not.toHaveBeenCalled()
    expect(deps.setPassword).not.toHaveBeenCalled()
  })
})

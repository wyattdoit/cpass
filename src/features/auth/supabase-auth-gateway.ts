import { FunctionsHttpError, isAuthSessionMissingError } from '@supabase/supabase-js'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { z } from 'zod'

import type { AuthGateway, AuthUser, PasswordAuthAction } from '@/features/auth/auth-controller.ts'

const displayNameKey = 'cpa_display_name'
const loginUsernameKey = 'cpa_login_username'
const sessionSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1) })
const usernameSchema = z.object({ username: z.string().min(1) })
const credentialErrorSchema = z.object({ message: z.string().min(1).max(160) })

function account(user: User): AuthUser {
  const displayName: unknown = user.user_metadata[displayNameKey]
  const loginUsername: unknown = user.app_metadata[loginUsernameKey]
  return {
    id: user.id,
    displayName: typeof displayName === 'string' && displayName.trim() && displayName.length <= 32 ? displayName.trim() : undefined,
    ...(user.is_anonymous === true && { isAnonymous: true }),
    ...(typeof loginUsername === 'string' && { loginUsername }),
  }
}

export class SupabaseAuthGateway implements AuthGateway {
  constructor(private readonly client: SupabaseClient) {}

  async getUser(): Promise<AuthUser | null> {
    const { data, error } = await this.client.auth.getUser()
    if (isAuthSessionMissingError(error)) return null
    if (error) throw error
    return data.user === null ? null : account(data.user)
  }

  async updateDisplayName(userId: string, displayName: string): Promise<AuthUser> {
    const session = await this.client.auth.getSession()
    if (session.error) throw session.error
    if (session.data.session?.user.id !== userId) throw new Error('当前账号已变更，请重新登录')
    const { data, error } = await this.client.auth.updateUser({ data: { [displayNameKey]: displayName } })
    if (error) throw error
    return account(data.user)
  }

  async signInWithGitHub(redirectTo: string): Promise<void> {
    const { error } = await this.client.auth.signInWithOAuth({ provider: 'github', options: { redirectTo } })
    if (error) throw error
  }

  async authenticateWithPassword(action: PasswordAuthAction, username: string, password: string): Promise<string> {
    const data = await this.requestCredentials({ action, username, password })
    const session = sessionSchema.safeParse(data)
    if (!session.success) throw new Error('未取得登录会话，请重试。')
    const { data: signedIn, error } = await this.client.auth.setSession(session.data)
    if (error || !signedIn.user) throw new Error('未能保存登录会话，请重试。')
    return signedIn.user.id
  }

  async setPassword(userId: string, username: string, password: string): Promise<string> {
    const { data, error } = await this.client.auth.getSession()
    if (error) throw error
    if (data.session?.user.id !== userId) throw new Error('当前账号已变更，请重新登录。')
    const result = usernameSchema.safeParse(await this.requestCredentials(
      { action: 'set-password', username, password },
      data.session.access_token,
    ))
    if (!result.success) throw new Error('暂时无法确认设置结果，请刷新后查看。')
    try {
      const signedInUserId = await this.authenticateWithPassword('sign-in', result.data.username, password)
      if (signedInUserId !== userId) throw new Error('Account changed')
    } catch {
      throw new Error('登录设置已保存，请退出后使用新密码重新登录。')
    }
    return result.data.username
  }

  private async requestCredentials(body: { action: PasswordAuthAction | 'set-password'; username: string; password: string }, token?: string): Promise<unknown> {
    if (!navigator.onLine) throw new Error('请联网后使用账号密码功能。')
    const { data, error } = await this.client.functions.invoke<unknown>('account-credentials', {
      body,
      ...(token && { headers: { Authorization: `Bearer ${token}` } }),
    })
    if (error instanceof FunctionsHttpError) {
      const response: Response = error.context
      const payload = credentialErrorSchema.safeParse(await response.json().catch(() => null))
      if (payload.success) throw new Error(payload.data.message)
    }
    if (error) throw new Error('账号服务暂时不可用，请稍后重试。')
    return data
  }

  async exchangeCodeForSession(code: string): Promise<void> {
    const { error } = await this.client.auth.exchangeCodeForSession(code)
    if (error) throw error
  }

  async signOut(): Promise<void> {
    const { error } = await this.client.auth.signOut({ scope: 'local' })
    if (error) throw error
  }
}

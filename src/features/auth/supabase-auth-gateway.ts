import { isAuthSessionMissingError } from '@supabase/supabase-js'
import type { SupabaseClient, User } from '@supabase/supabase-js'

import type { AuthGateway, AuthUser } from '@/features/auth/auth-controller.ts'

const displayNameKey = 'cpa_display_name'

function account(user: User): AuthUser {
  const displayName: unknown = user.user_metadata[displayNameKey]
  return {
    id: user.id,
    displayName: typeof displayName === 'string' && displayName.trim() && displayName.length <= 32 ? displayName.trim() : undefined,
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

  async exchangeCodeForSession(code: string): Promise<void> {
    const { error } = await this.client.auth.exchangeCodeForSession(code)
    if (error) throw error
  }

  async signOut(): Promise<void> {
    const { error } = await this.client.auth.signOut({ scope: 'local' })
    if (error) throw error
  }
}

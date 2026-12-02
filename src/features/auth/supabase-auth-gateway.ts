import { isAuthSessionMissingError } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { AuthGateway } from '@/features/auth/auth-controller.ts'

export class SupabaseAuthGateway implements AuthGateway {
  constructor(private readonly client: SupabaseClient) {}

  async getUser(): Promise<{ id: string } | null> {
    const { data, error } = await this.client.auth.getUser()
    if (isAuthSessionMissingError(error)) return null
    if (error) throw error
    return data.user === null ? null : { id: data.user.id }
  }

  async isAllowed(userId: string): Promise<boolean> {
    const { data, error } = await this.client.from('allowed_users').select('user_id').eq('user_id', userId).maybeSingle()
    if (error) throw error
    return data !== null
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
    const { error } = await this.client.auth.signOut()
    if (error) throw error
  }
}

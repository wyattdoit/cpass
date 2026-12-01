import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface PublicSupabaseConfig {
  url?: string | undefined
  publishableKey?: string | undefined
}

/** Public browser credentials only. Never pass a secret or service_role key. */
export function createSupabaseBrowserClient(config: PublicSupabaseConfig): SupabaseClient | null {
  const url = config.url?.trim()
  const key = config.publishableKey?.trim()
  if (!url || !key) return null
  return createClient(url, key, {
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: false,
      persistSession: true,
      autoRefreshToken: true,
    },
  })
}

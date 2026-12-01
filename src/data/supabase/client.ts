import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface PublicSupabaseConfig {
  url?: string | undefined
  publishableKey?: string | undefined
}

/** PostgrestError does not consistently expose the HTTP response status. Add it
 * to the JSON error payload at the fetch boundary so the transport layer can
 * preserve the real 401/403/429/5xx response instead of guessing from text.
 */
export function captureResponseStatus(fetcher: typeof fetch = globalThis.fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetcher(input, init)
    if (response.ok || !/json/i.test(response.headers.get('Content-Type') ?? '')) return response
    const payload: unknown = await response.clone().json().catch(() => null)
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return response
    return new Response(JSON.stringify({ ...payload, status: response.status, statusCode: response.status }), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }
}

/** Public browser credentials only. Never pass a secret or service_role key. */
export function createSupabaseBrowserClient(config: PublicSupabaseConfig): SupabaseClient | null {
  const url = config.url?.trim()
  const key = config.publishableKey?.trim()
  if (!url || !key) return null
  return createClient(url, key, {
    global: { fetch: captureResponseStatus() },
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: false,
      persistSession: true,
      autoRefreshToken: true,
    },
  })
}

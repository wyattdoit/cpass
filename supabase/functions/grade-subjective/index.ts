import { createClient } from '@supabase/supabase-js'

import { gradeSubjective } from './handler.ts'

function getProjectKey(keysName: string, legacyName: string): string {
  const keys = JSON.parse(Deno.env.get(keysName) || '{}') as { default?: string }
  return keys.default || Deno.env.get(legacyName) || ''
}

const projectUrl = Deno.env.get('SUPABASE_URL') ?? ''
const options = { auth: { persistSession: false, autoRefreshToken: false } }
const authClient = createClient(projectUrl, getProjectKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), options)
const quotaClient = createClient(projectUrl, getProjectKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), options)

Deno.serve((request) => gradeSubjective(request, {
  apiKey: Deno.env.get('DEEPSEEK_API_KEY'),
  fetch,
  async authenticate(token) {
    const { data, error } = await authClient.auth.getUser(token)
    if (error && ![400, 401, 403].includes(error.status ?? 0)) throw error
    return data.user && !data.user.is_anonymous ? data.user.id : null
  },
  async consumeQuota(userId) {
    const { data, error } = await quotaClient.rpc('consume_subjective_grading_quota', { p_user_id: userId })
    if (error || typeof data !== 'boolean') throw new Error('Quota check failed')
    return data
  },
}))

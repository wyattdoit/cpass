import { createClient } from '@supabase/supabase-js'
import type { AuthError } from '@supabase/supabase-js'

import { accountCredentials, CredentialError } from './handler.ts'

function getProjectKey(keysName: string, legacyName: string): string {
  const keys = JSON.parse(Deno.env.get(keysName) || '{}') as { default?: string }
  return keys.default || Deno.env.get(legacyName) || ''
}

const projectUrl = Deno.env.get('SUPABASE_URL') ?? ''
const publicKey = getProjectKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
const secretKey = getProjectKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const admin = createClient(projectUrl, secretKey, { auth })
const usernameKey = 'cpa_login_username'

async function findEmail(username: string): Promise<string | null> {
  const { data, error } = await admin.rpc('find_account_login_email', { p_username: username })
  if (error || (data !== null && typeof data !== 'string')) throw new Error('Username lookup failed')
  return data
}

function loginEmail() {
  return `cpa-${crypto.randomUUID()}@login.cpa-pass.invalid`
}

async function handleWriteError(error: AuthError, username: string, ownEmail?: string): Promise<never> {
  const owner = await findEmail(username)
  if (owner && owner !== ownEmail) throw new CredentialError(409, '该登录用户名已被使用。')
  if (error.code === 'weak_password') throw new CredentialError(400, '密码强度不足，请换一个密码。')
  if (error.status === 429) throw new CredentialError(429, '请求过多，请稍后再试。')
  throw error
}

Deno.serve((request) => {
  const client = createClient(projectUrl, publicKey, { auth })
  return accountCredentials(request, {
    findEmail,
    async reserveRegistration() {
      const { data, error } = await admin.rpc('reserve_account_registration')
      if (error || typeof data !== 'boolean') throw new Error('Registration throttle failed')
      return data
    },
    async createAccount(username, password) {
      if (await findEmail(username)) throw new CredentialError(409, '该登录用户名已被使用。')
      const email = loginEmail()
      const { error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        app_metadata: { [usernameKey]: username },
      })
      if (error) await handleWriteError(error, username)
      return email
    },
    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({ email, password })
      if (error?.status === 429) throw new CredentialError(429, '登录请求过多，请稍后再试。')
      if (error?.code === 'invalid_credentials' || error?.code === 'email_not_confirmed' || error?.code === 'user_banned') {
        throw new CredentialError(401, '用户名或密码错误。')
      }
      if (error || !data.session) throw new Error('Password sign-in failed')
      const { access_token, refresh_token } = data.session
      return { access_token, refresh_token }
    },
    async setPassword(token, username, password) {
      const { data, error } = await client.auth.getUser(token)
      if (error && ![400, 401, 403].includes(error.status ?? 0)) throw error
      const user = data.user
      if (!user || user.is_anonymous) throw new CredentialError(401, '请重新登录后设置用户名和密码。')
      const owner = await findEmail(username)
      if (owner && owner !== user.email) throw new CredentialError(409, '该登录用户名已被使用。')
      const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
        password,
        ...(!user.email && { email: loginEmail(), email_confirm: true }),
        app_metadata: { [usernameKey]: username },
      })
      if (updateError) await handleWriteError(updateError, username, user.email)
    },
  })
})

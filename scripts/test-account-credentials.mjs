import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const root = fileURLToPath(new URL('../', import.meta.url))
const status = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { cwd: root, encoding: 'utf8' }))
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const client = createClient(status.API_URL, status.ANON_KEY, { auth })
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth })
const suffix = randomUUID().slice(0, 12)
const createdIds = new Set()

async function call(action, username, password, expectedStatus, token) {
  const response = await fetch(`${status.API_URL}/functions/v1/account-credentials`, {
    method: 'POST',
    headers: {
      apikey: status.ANON_KEY,
      'content-type': 'application/json',
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ action, username, password }),
    signal: AbortSignal.timeout(15_000),
  })
  assert.equal(response.status, expectedStatus, `Account endpoint action ${action}`)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return await response.json()
}

async function readUser(session) {
  assert.deepEqual(Object.keys(session).sort(), ['access_token', 'refresh_token'])
  const { data, error } = await client.auth.getUser(session.access_token)
  assert.ok(!error && data.user, 'Returned access token must identify a real account')
  return data.user
}

try {
  const username = `cpa-${suffix}`
  const password = randomUUID()
  const registered = await call('sign-up', username.toUpperCase(), password, 200)
  const registeredUser = await readUser(registered)
  createdIds.add(registeredUser.id)
  assert.equal(registeredUser.app_metadata.cpa_login_username, username)

  await call('sign-up', username.toUpperCase(), randomUUID(), 409)
  const wrongPassword = await call('sign-in', username, randomUUID(), 401)
  const unknownUsername = await call('sign-in', `unknown-${suffix}`, randomUUID(), 401)
  assert.deepEqual(wrongPassword, unknownUsername)
  const signedIn = await call('sign-in', username.toUpperCase(), password, 200)
  assert.equal((await readUser(signedIn)).id, registeredUser.id)
  console.log('PASS account registration, duplicate username rejection and password sign-in')

  const email = `cpa-existing-${suffix}@example.test`
  const existingPassword = randomUUID()
  const { data: existing, error: createError } = await admin.auth.admin.createUser({
    email, password: existingPassword, email_confirm: true,
    app_metadata: { test_account_marker: true },
    user_metadata: { cpa_display_name: '既有账号' },
  })
  assert.ok(!createError && existing.user, 'Existing account fixture must be created')
  createdIds.add(existing.user.id)
  const { data: existingLogin, error: loginError } = await client.auth.signInWithPassword({ email, password: existingPassword })
  assert.ok(!loginError && existingLogin.session, 'Existing account must have a session')
  const existingToken = existingLogin.session.access_token
  const claimed = `existing-${suffix}`
  const newPassword = randomUUID()
  await call('set-password', claimed, newPassword, 401)
  await call('set-password', claimed, newPassword, 401, 'invalid')
  await call('set-password', username, newPassword, 409, existingToken)
  assert.deepEqual(await call('set-password', claimed.toUpperCase(), newPassword, 200, existingToken), { username: claimed })

  await call('sign-in', claimed, existingPassword, 401)
  const reauthenticated = await call('sign-in', claimed, newPassword, 200)
  const reauthenticatedUser = await readUser(reauthenticated)
  assert.equal(reauthenticatedUser.id, existing.user.id)
  assert.equal(reauthenticatedUser.email, email)
  assert.equal(reauthenticatedUser.app_metadata.test_account_marker, true)
  assert.equal(reauthenticatedUser.user_metadata.cpa_display_name, '既有账号')
  console.log('PASS existing account password change preserves account ID, email and metadata')
} finally {
  await Promise.allSettled([...createdIds].map((id) => admin.auth.admin.deleteUser(id)))
}

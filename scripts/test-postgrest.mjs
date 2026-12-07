import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import 'fake-indexeddb/auto'
import { createClient } from '@supabase/supabase-js'
import { createServer } from 'vite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const status = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { cwd: root, encoding: 'utf8' }))
const email = `sync-${crypto.randomUUID()}@example.test`
const password = crypto.randomUUID()
let userId = null
let vite

async function request(url, options = {}) {
  const response = await fetch(url, options)
  if (!response.ok) throw new Error(`Local PostgREST/Auth request failed with HTTP ${response.status}`)
  return response
}

try {
  const adminResponse = await request(`${status.API_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: status.SERVICE_ROLE_KEY, Authorization: `Bearer ${status.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true }),
  })
  const adminUser = await adminResponse.json()
  userId = adminUser.id
  assert.match(userId, /^[0-9a-f-]{36}$/)

  vite = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: [{ find: '@', replacement: path.join(root, 'src') }] },
    server: { middlewareMode: true },
    appType: 'custom',
  })
  const { SupabaseEventApi, normalizeSupabaseRow } = await vite.ssrLoadModule('/src/data/supabase/event-api.ts')
  const { SupabaseAuthGateway } = await vite.ssrLoadModule('/src/features/auth/supabase-auth-gateway.ts')
  const { createEvent } = await vite.ssrLoadModule('/src/domain/events.ts')
  const { canonicalJson, hashableEvent, verifyEventHash } = await vite.ssrLoadModule('/src/domain/canonical.ts')
  const { LocalEventStore } = await vite.ssrLoadModule('/src/data/local/event-store.ts')
  const { SyncEngine } = await vite.ssrLoadModule('/src/data/sync/sync-engine.ts')
  if (globalThis.navigator && !('onLine' in globalThis.navigator)) Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true })

  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: sessionData, error: signInError } = await client.auth.signInWithPassword({ email, password })
  assert.equal(signInError, null)
  assert.ok(sessionData.session)
  const auth = new SupabaseAuthGateway(client)
  assert.equal((await auth.getUser()).displayName, undefined)
  await assert.rejects(() => auth.updateDisplayName(crypto.randomUUID(), '其他账号'), /当前账号已变更/)
  assert.deepEqual(await auth.updateDisplayName(userId, '备考同学'), { id: userId, displayName: '备考同学' })
  assert.deepEqual(await auth.getUser(), { id: userId, displayName: '备考同学' })
  console.log('PASS real Supabase Auth display-name update and readback')
  const api = new SupabaseEventApi(client)
  const event = await createEvent({
    user_id: userId,
    event_id: crypto.randomUUID(),
    event_type: 'favorite.changed',
    aggregate_id: crypto.randomUUID(),
    schema_version: 1,
    device_id: crypto.randomUUID(),
    client_at: new Date().toISOString(),
    payload: { favorite: true, question_version: 1, content_hash: 'a'.repeat(64) },
  })
  const secondEvent = await createEvent({
    ...event,
    event_id: crypto.randomUUID(),
    aggregate_id: crypto.randomUUID(),
    payload: { ...event.payload, favorite: false },
  })
  const caseProgress = await createEvent({
    ...event,
    event_id: crypto.randomUUID(),
    event_type: 'case.progress_saved',
    aggregate_id: crypto.randomUUID(),
    payload: {
      case_version: 1,
      run_id: crypto.randomUUID(),
      exercise: 'transfer',
      answers: [['delivery'], ['recognized']],
    },
  })
  const store = await LocalEventStore.open(userId, { databaseName: `postgrest-source-${crypto.randomUUID()}` })
  const second = await LocalEventStore.open(userId, { databaseName: `postgrest-destination-${crypto.randomUUID()}` })
  try {
    await store.appendEvents([event, secondEvent, caseProgress])
    const engine = new SyncEngine({ store, gateway: api, autoReconcile: false })
    await engine.syncNow()
    const receipt = await store.db.receipts.get(event.event_id)
    assert.equal(receipt.event_hash, event.event_hash)
    assert.match(receipt.server_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    await engine.stop()
    await api.insertIgnore([caseProgress])

    const rawResponse = await request(`${status.REST_URL}/study_events?event_id=eq.${event.event_id}&select=*`, {
      headers: { apikey: status.ANON_KEY, Authorization: `Bearer ${sessionData.session.access_token}` },
    })
    const rawRows = await rawResponse.json()
    assert.equal(rawRows.length, 1)
    assert.match(rawRows[0].client_at, /\+00:00$/)
    const normalized = normalizeSupabaseRow(rawRows[0])
    assert.equal(normalized.client_at, event.client_at)
    assert.match(normalized.server_at, /\.\d{3}Z$/)
    assert.equal(await verifyEventHash(normalized), true)
    assert.equal(canonicalJson(hashableEvent(normalized)), canonicalJson(hashableEvent(event)))

    const otherEngine = new SyncEngine({ store: second, gateway: api, autoReconcile: false, pageSize: 1 })
    await otherEngine.syncNow()
    const pulled = await second.getAllEvents()
    assert.equal(pulled.length, 3)
    const pulledEvent = pulled.find((item) => item.event_id === event.event_id)
    assert.ok(pulledEvent)
    assert.equal(await verifyEventHash(pulledEvent), true)
    assert.equal(canonicalJson(hashableEvent(pulledEvent)), canonicalJson(hashableEvent(event)))
    const pulledCaseProgress = pulled.filter((item) => item.event_id === caseProgress.event_id)
    assert.equal(pulledCaseProgress.length, 1)
    assert.equal(pulledCaseProgress[0].event_type, 'case.progress_saved')
    assert.equal(pulledCaseProgress[0].event_hash, caseProgress.event_hash)
    assert.deepEqual(pulledCaseProgress[0].payload, caseProgress.payload)
    await otherEngine.stop()

    const conflict = await createEvent({ ...event, payload: { ...event.payload, favorite: false } })
    await api.insertIgnore([conflict])
    const readBack = (await api.fetchByIds([event.event_id]))[0]
    assert.equal(canonicalJson(hashableEvent(readBack)), canonicalJson(hashableEvent(event)))
    assert.notEqual(readBack.event_hash, conflict.event_hash)

    const controller = new AbortController()
    const cancelled = api.fetchPage({ after: null, since: null, limit: 1 }, controller.signal)
    controller.abort(new DOMException('integration cancellation', 'AbortError'))
    await assert.rejects(cancelled, (error) => String(error?.message).includes('AbortError') && String(error?.hint).includes('manual cancellation'))
  } finally {
    await store.close()
    await second.close()
  }
  console.log('PASS real PostgREST +00:00 upload/pull, conflict-ignore, LocalEventStore receipts and AbortSignal')
  console.log('PASS real PostgREST case progress upload, idempotent replay and second-device pull')
} finally {
  if (vite) await vite.close()
  if (userId) {
    await fetch(`${status.API_URL}/auth/v1/admin/users/${userId}`, {
      method: 'DELETE',
      headers: { apikey: status.SERVICE_ROLE_KEY, Authorization: `Bearer ${status.SERVICE_ROLE_KEY}` },
    }).catch(() => undefined)
  }
}

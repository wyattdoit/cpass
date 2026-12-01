import { PostgrestClient } from '@supabase/postgrest-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'

import { captureResponseStatus } from '@/data/supabase/client.ts'
import { SupabaseEventApi, SyncTransportError } from '@/data/supabase/event-api.ts'
import { classifySyncError } from '@/data/sync/retry.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'
import { openStore } from '../local/helpers.ts'
import { FakeEventGateway } from './helpers.ts'

const realErrorCache = new Map<number, unknown>()

async function realPostgrestError(status: number): Promise<unknown> {
  const cached = realErrorCache.get(status)
  if (cached) return cached
  const fetcher = captureResponseStatus(async () => new Response(JSON.stringify({
    code: status === 401 ? 'PGRST301' : status === 403 ? '42501' : 'PGRST000',
    message: `HTTP ${status} from real PostgrestClient`,
    details: 'preserved details',
    hint: 'preserved hint',
  }), { status, headers: { 'Content-Type': 'application/json' } }))
  const postgrest = new PostgrestClient('http://postgrest.test', { fetch: fetcher })
  const client = { from: (table: string) => postgrest.from(table) } as unknown as SupabaseClient
  const api = new SupabaseEventApi(client)
  const error = await api.fetchPage({ after: null, since: null, limit: 1 }).catch((error: unknown) => error)
  realErrorCache.set(status, error)
  return error
}

describe('Supabase transport error fidelity', () => {
  it.each([429, 500, 503])('preserves real PostgrestClient HTTP %i fields and classifies transient retry', async (status) => {
    const error = await realPostgrestError(status)
    expect(error).toBeInstanceOf(SyncTransportError)
    expect(error).toMatchObject({
      status,
      statusCode: status,
      code: 'PGRST000',
      message: `HTTP ${status} from real PostgrestClient`,
      details: 'preserved details',
      hint: 'preserved hint',
    })
    expect(classifySyncError(error).kind).toBe('transient')
  }, 20_000)

  it.each([401, 403])('maps real PostgrestClient HTTP %i without infinite retry', async (status) => {
    const error = await realPostgrestError(status)
    expect(error).toBeInstanceOf(SyncTransportError)
    expect(classifySyncError(error).kind).toBe(status === 401 ? 'auth' : 'permanent')
  })

  it('schedules backoff for a real 503 transport failure', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const error = await realPostgrestError(503)
    gateway.fetchPage = async () => { throw error }
    const engine = new SyncEngine({ store, gateway, autoReconcile: false, random: () => 0 })
    await expect(engine.syncNow()).rejects.toBe(error)
    expect(engine.snapshot()).toMatchObject({ status: 'needs_attention', consecutiveFailures: 1, nextRetryAt: expect.any(String) })
    expect(Date.parse(engine.snapshot().nextRetryAt!) - Date.now()).toBeGreaterThanOrEqual(900)
    await engine.stop()
  }, 20_000)
})

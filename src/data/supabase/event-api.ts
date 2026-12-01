import type { SupabaseClient } from '@supabase/supabase-js'

import { SupabaseTimestampSchema } from '@/domain/events.ts'
import type { StudyEvent } from '@/domain/events.ts'
import { SyncCursorSchema } from '@/data/local/schema.ts'
import type { SyncCursor } from '@/data/local/schema.ts'

const wireCursorTimestamp = Symbol('cpa.supabase.wire-cursor-timestamp')

function canonicalCursorTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !SupabaseTimestampSchema.safeParse(value).success) return null
  const base = new Date(value).toISOString()
  const fraction = value.match(/\.(\d+)/)?.[1]
  return fraction && fraction.length > 3 ? base.replace(/\.\d{3}Z$/, `.${fraction.slice(0, 6)}Z`) : base
}

export function supabaseCursorTimestamp(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null
  const row = input as Record<string | symbol, unknown>
  return canonicalCursorTimestamp(row[wireCursorTimestamp] ?? row['server_at'])
}

export interface RemotePageQuery {
  after: SyncCursor | null
  since: string | null
  limit: number
}

export interface EventGateway {
  userId(signal?: AbortSignal): Promise<string>
  insertIgnore(events: readonly StudyEvent[], signal?: AbortSignal): Promise<void>
  fetchByIds(eventIds: readonly string[], signal?: AbortSignal): Promise<unknown[]>
  fetchPage(query: RemotePageQuery, signal?: AbortSignal): Promise<unknown[]>
}

/** PostgREST renders timestamptz with offsets and optional fractional seconds.
 * Canonical event hashes always use UTC milliseconds, so normalize only valid
 * wire timestamps and leave malformed values for quarantine/schema handling.
 */
export function normalizeSupabaseRow(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input
  const row = { ...(input as Record<string, unknown>) }
  const originalCursor = (input as Record<string | symbol, unknown>)[wireCursorTimestamp] ?? row['server_at']
  for (const field of ['client_at', 'server_at'] as const) {
    const value = row[field]
    if (typeof value !== 'string') continue
    const parsed = SupabaseTimestampSchema.safeParse(value)
    if (parsed.success) row[field] = new Date(parsed.data).toISOString()
  }
  const cursor = canonicalCursorTimestamp(originalCursor)
  if (cursor !== null) Object.defineProperty(row, wireCursorTimestamp, { value: cursor, enumerable: false })
  return row
}

export function eventInsertRow(event: StudyEvent): Record<string, unknown> {
  return {
    user_id: event.user_id,
    event_id: event.event_id,
    event_hash: event.event_hash,
    event_type: event.event_type,
    aggregate_id: event.aggregate_id,
    payload: event.payload,
    schema_version: event.schema_version,
    device_id: event.device_id,
    client_at: event.client_at,
  }
}

function numericStatus(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function statusFromCode(code: unknown): number | undefined {
  if (code === 'PGRST301') return 401
  if (code === '42501') return 403
  return undefined
}

export class SyncTransportError extends Error {
  readonly code: string | undefined
  readonly details: unknown
  readonly hint: unknown
  readonly status: number | undefined
  readonly statusCode: number | undefined

  constructor(input: unknown) {
    const value = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {}
    super(typeof value['message'] === 'string' ? value['message'] : String(input), { cause: input })
    this.name = 'SyncTransportError'
    this.code = typeof value['code'] === 'string' ? value['code'] : undefined
    this.details = value['details']
    this.hint = value['hint']
    this.status = numericStatus(value['status']) ?? numericStatus(value['statusCode']) ?? statusFromCode(this.code)
    this.statusCode = numericStatus(value['statusCode']) ?? this.status
  }
}

export function toSyncTransportError(error: unknown): SyncTransportError {
  return error instanceof SyncTransportError ? error : new SyncTransportError(error)
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
}

async function raceWithAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return await operation
  return await new Promise<T>((resolve, reject) => {
    const aborted = () => {
      signal.removeEventListener('abort', aborted)
      reject(abortReason(signal))
    }
    signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) aborted()
    void operation.then(
      (value) => { signal.removeEventListener('abort', aborted); resolve(value) },
      (error: unknown) => { signal.removeEventListener('abort', aborted); reject(error) },
    )
  })
}

export class SupabaseEventApi implements EventGateway {
  constructor(private readonly client: SupabaseClient) {}

  async userId(signal?: AbortSignal): Promise<string> {
    const { data, error } = await raceWithAbort(this.client.auth.getUser(), signal)
    if (error) throw toSyncTransportError(error)
    if (!data.user) throw new SyncTransportError({ message: 'Authentication is required', status: 401 })
    return data.user.id
  }

  async insertIgnore(events: readonly StudyEvent[], signal?: AbortSignal): Promise<void> {
    let query = this.client.from('study_events').upsert(events.map(eventInsertRow), {
      onConflict: 'user_id,event_id',
      // PostgREST emits INSERT ... ON CONFLICT DO NOTHING. This is deliberately
      // not a merge/update upsert: immutable remote rows are never overwritten.
      ignoreDuplicates: true,
    })
    if (signal) query = query.abortSignal(signal)
    const { error } = await query
    if (error) throw toSyncTransportError(error)
  }

  async fetchByIds(eventIds: readonly string[], signal?: AbortSignal): Promise<unknown[]> {
    let query = this.client.from('study_events').select('*').in('event_id', eventIds)
    if (signal) query = query.abortSignal(signal)
    const { data, error } = await query
    if (error) throw toSyncTransportError(error)
    return (data ?? []).map(normalizeSupabaseRow)
  }

  async fetchPage(query: RemotePageQuery, signal?: AbortSignal): Promise<unknown[]> {
    if (query.limit < 1 || query.limit > 200) throw new Error('Remote page size must be between 1 and 200')
    let request = this.client.from('study_events').select('*')
    if (query.after) {
      const cursor = SyncCursorSchema.parse(query.after)
      request = request.or(`server_at.gt.${cursor.server_at},and(server_at.eq.${cursor.server_at},event_id.gt.${cursor.event_id})`)
    } else if (query.since !== null) {
      request = request.gte('server_at', query.since)
    }
    request = request.order('server_at', { ascending: true }).order('event_id', { ascending: true }).limit(query.limit)
    if (signal) request = request.abortSignal(signal)
    const { data, error } = await request
    if (error) throw toSyncTransportError(error)
    return (data ?? []).map(normalizeSupabaseRow)
  }
}

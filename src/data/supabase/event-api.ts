import type { SupabaseClient } from '@supabase/supabase-js'

import type { StudyEvent } from '@/domain/events.ts'
import { SyncCursorSchema } from '@/data/local/schema.ts'
import type { SyncCursor } from '@/data/local/schema.ts'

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

export class SupabaseEventApi implements EventGateway {
  constructor(private readonly client: SupabaseClient) {}

  async userId(signal?: AbortSignal): Promise<string> {
    const { data, error } = await this.client.auth.getUser()
    if (signal?.aborted) throw signal.reason
    if (error) throw error
    if (!data.user) throw Object.assign(new Error('Authentication is required'), { status: 401 })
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
    if (error) throw error
  }

  async fetchByIds(eventIds: readonly string[], signal?: AbortSignal): Promise<unknown[]> {
    let query = this.client.from('study_events').select('*').in('event_id', eventIds)
    if (signal) query = query.abortSignal(signal)
    const { data, error } = await query
    if (error) throw error
    return data ?? []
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
    if (error) throw error
    return data ?? []
  }
}

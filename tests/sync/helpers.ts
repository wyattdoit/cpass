import 'fake-indexeddb/auto'

import type { StudyEvent } from '@/domain/events.ts'
import type { EventGateway, RemotePageQuery } from '@/data/supabase/event-api.ts'
import type { SyncCursor } from '@/data/local/schema.ts'

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
}

export async function abortableDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  if (milliseconds <= 0) return
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', aborted)
      resolve()
    }, milliseconds)
    const aborted = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', aborted)
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', aborted, { once: true })
  })
}

async function abortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  throwIfAborted(signal)
  if (!signal) return await operation
  return await new Promise<T>((resolve, reject) => {
    const aborted = () => reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', aborted, { once: true })
    void operation.then(
      (value) => { signal.removeEventListener('abort', aborted); resolve(value) },
      (error: unknown) => { signal.removeEventListener('abort', aborted); reject(error instanceof Error ? error : new Error(String(error))) },
    )
  })
}

function postgrestTimestamp(value: string): string {
  return new Date(value).toISOString().replace(/(?:\.000)?Z$/, '+00:00')
}

function postgrestRow(event: StudyEvent): StudyEvent {
  return {
    ...event,
    client_at: postgrestTimestamp(event.client_at),
    ...(event.server_at ? { server_at: postgrestTimestamp(event.server_at) } : {}),
  }
}

export class FakeEventGateway implements EventGateway {
  readonly rows = new Map<string, StudyEvent>()
  readonly hidden = new Map<string, StudyEvent>()
  currentUserId: string
  insertFailures = 0
  userCalls = 0
  userDelayMs = 0
  insertCalls = 0
  insertDelayMs = 0
  fetchDelayMs = 0
  serverClockMs = Date.parse('2026-12-01T00:00:10.000Z')
  pageCalls: RemotePageQuery[] = []
  beforeInsert: ((signal?: AbortSignal) => Promise<void>) | null = null
  beforeFetchPage: ((query: RemotePageQuery, signal?: AbortSignal) => Promise<void>) | null = null

  constructor(userId: string) {
    this.currentUserId = userId
  }

  async userId(signal?: AbortSignal): Promise<string> {
    this.userCalls += 1
    await abortableDelay(this.userDelayMs, signal)
    throwIfAborted(signal)
    return this.currentUserId
  }

  async insertIgnore(events: readonly StudyEvent[], signal?: AbortSignal): Promise<void> {
    this.insertCalls += 1
    throwIfAborted(signal)
    if (this.beforeInsert) await abortable(this.beforeInsert(signal), signal)
    await abortableDelay(this.insertDelayMs, signal)
    // ON CONFLICT (user_id,event_id) DO NOTHING: an existing immutable row is
    // never replaced, including when the eventual response is lost.
    for (const event of events) {
      throwIfAborted(signal)
      if (this.rows.has(event.event_id)) continue
      this.rows.set(event.event_id, { ...event, server_at: new Date(this.serverClockMs++).toISOString() })
    }
    if (this.insertFailures > 0) {
      this.insertFailures -= 1
      throw Object.assign(new Error('response lost'), { code: 'network' })
    }
  }

  async fetchByIds(eventIds: readonly string[], signal?: AbortSignal): Promise<unknown[]> {
    await abortableDelay(this.fetchDelayMs, signal)
    throwIfAborted(signal)
    return eventIds.flatMap((id) => {
      const event = this.rows.get(id)
      return event ? [postgrestRow(event)] : []
    })
  }

  async fetchPage(query: RemotePageQuery, signal?: AbortSignal): Promise<unknown[]> {
    this.pageCalls.push({ ...query, after: query.after ? { ...query.after } : null })
    if (this.beforeFetchPage) await abortable(this.beforeFetchPage(query, signal), signal)
    await abortableDelay(this.fetchDelayMs, signal)
    throwIfAborted(signal)
    let events = [...this.rows.values()]
    if (query.since !== null) events = events.filter((event) => Date.parse(event.server_at ?? '') >= Date.parse(query.since ?? ''))
    if (query.after !== null) events = events.filter((event) => compareKey(event.server_at ?? '', event.event_id, query.after as SyncCursor) > 0)
    return events
      .sort((a, b) => Date.parse(a.server_at ?? '') - Date.parse(b.server_at ?? '') || a.event_id.localeCompare(b.event_id))
      .slice(0, query.limit)
      .map(postgrestRow)
  }

  publishHidden(): void {
    for (const [id, event] of this.hidden) this.rows.set(id, event)
    this.hidden.clear()
  }
}

function compareKey(serverAt: string, eventId: string, cursor: SyncCursor): number {
  return Date.parse(serverAt) - Date.parse(cursor.server_at) || eventId.localeCompare(cursor.event_id)
}

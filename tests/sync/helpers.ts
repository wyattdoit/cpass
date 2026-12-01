import 'fake-indexeddb/auto'

import type { StudyEvent } from '@/domain/events.ts'
import type { EventGateway, RemotePageQuery } from '@/data/supabase/event-api.ts'
import type { SyncCursor } from '@/data/local/schema.ts'

export class FakeEventGateway implements EventGateway {
  readonly rows = new Map<string, StudyEvent>()
  readonly hidden = new Map<string, StudyEvent>()
  currentUserId: string
  insertFailures = 0
  insertCalls = 0
  pageCalls: RemotePageQuery[] = []
  beforeInsert: (() => Promise<void>) | null = null

  constructor(userId: string) {
    this.currentUserId = userId
  }

  async userId(): Promise<string> {
    return this.currentUserId
  }

  async insertIgnore(events: readonly StudyEvent[]): Promise<void> {
    this.insertCalls += 1
    await this.beforeInsert?.()
    if (this.insertFailures > 0) {
      this.insertFailures -= 1
      for (const event of events) this.rows.set(event.event_id, { ...event, server_at: '2026-12-01T00:00:10.000Z' })
      throw Object.assign(new Error('response lost'), { code: 'network' })
    }
    for (const event of events) {
      if (!this.rows.has(event.event_id)) this.rows.set(event.event_id, { ...event, server_at: '2026-12-01T00:00:10.000Z' })
    }
  }

  async fetchByIds(eventIds: readonly string[]): Promise<unknown[]> {
    return eventIds.flatMap((id) => {
      const event = this.rows.get(id)
      return event ? [event] : []
    })
  }

  async fetchPage(query: RemotePageQuery): Promise<unknown[]> {
    this.pageCalls.push(query)
    let events = [...this.rows.values()]
    if (query.since !== null) events = events.filter((event) => Date.parse(event.server_at ?? '') >= Date.parse(query.since ?? ''))
    if (query.after !== null) {
      events = events.filter((event) => compareKey(event.server_at ?? '', event.event_id, query.after as SyncCursor) > 0)
    }
    return events
      .sort((a, b) => (a.server_at ?? '').localeCompare(b.server_at ?? '') || a.event_id.localeCompare(b.event_id))
      .slice(0, query.limit)
  }

  publishHidden(): void {
    for (const [id, event] of this.hidden) this.rows.set(id, event)
    this.hidden.clear()
  }
}

function compareKey(serverAt: string, eventId: string, cursor: SyncCursor): number {
  return serverAt.localeCompare(cursor.server_at) || eventId.localeCompare(cursor.event_id)
}

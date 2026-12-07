import { describe, expect, it } from 'vitest'

import { createEvent, StudyEventSchema } from '@/domain/events.ts'
import { canonicalJson, verifyEventHash } from '@/domain/canonical.ts'
import { normalizeSupabaseRow, supabaseCursorTimestamp } from '@/data/supabase/event-api.ts'
import { MAX_UPLOAD_EVENTS, MAX_UPLOAD_UTF8_BYTES, requestUtf8Bytes, uploadBatch } from '@/data/sync/batching.ts'
import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { base, checkpoint, withValidHash } from '../domain/fixtures.ts'
import { FakeEventGateway } from './helpers.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`

describe('PostgREST wire compatibility and upload bounds', () => {
  it('normalizes legal timestamptz values before parsing while local creation stays strict', async () => {
    const event = await hashedCheckpoint(id(100), '2026-12-01T00:00:01.000Z')
    const row = normalizeSupabaseRow({ ...event, client_at: '2026-12-01T00:00:01+00:00', server_at: '2026-12-01T00:00:02+00:00' })
    const parsed = StudyEventSchema.parse(row)
    expect(parsed.client_at).toBe('2026-12-01T00:00:01.000Z')
    expect(parsed.server_at).toBe('2026-12-01T00:00:02.000Z')
    expect(await verifyEventHash(parsed)).toBe(true)
    const microseconds = normalizeSupabaseRow({ ...event, server_at: '2026-12-01T00:00:02.123456+00:00' })
    expect((microseconds as typeof event).server_at).toBe('2026-12-01T00:00:02.123Z')
    expect(supabaseCursorTimestamp(microseconds)).toBe('2026-12-01T00:00:02.123456Z')
    expect(supabaseCursorTimestamp(normalizeSupabaseRow(microseconds))).toBe('2026-12-01T00:00:02.123456Z')
    expect(StudyEventSchema.safeParse({ ...event, client_at: '2026-12-01T00:00:01+00:00' }).success).toBe(false)
    await expect(createEvent({ ...event, event_hash: undefined, client_at: '2026-12-01T00:00:01+00:00' } as never)).rejects.toThrow()
  })

  it('uploads and pulls PostgREST +00:00 rows through a real local store without losing hash identity', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const event = await hashedCheckpoint(id(101), '2026-12-01T00:00:01.000Z')
    await store.appendEvents([event])
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    await engine.syncNow()
    expect(await store.db.receipts.get(event.event_id)).toMatchObject({ event_hash: event.event_hash, server_at: '2026-12-01T00:00:10.000Z' })
    const second = await openStore()
    const other = new SyncEngine({ store: second, gateway, autoReconcile: false })
    await other.syncNow()
    expect(await second.getAllEvents()).toHaveLength(1)
    expect(await verifyEventHash((await second.getAllEvents())[0]!)).toBe(true)
    await Promise.all([engine.stop(), other.stop()])
  })

  it('aborts an in-flight gateway request instead of committing after AbortSignal', async () => {
    const gateway = new FakeEventGateway('10000000-0000-4000-8000-000000000001')
    const event = await hashedCheckpoint(id(102), '2026-12-01T00:00:01.000Z')
    gateway.insertDelayMs = 60_000
    const controller = new AbortController()
    const request = gateway.insertIgnore([event], controller.signal)
    controller.abort(new DOMException('cancelled', 'AbortError'))
    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(gateway.rows.size).toBe(0)
  })

  it('enforces 100 events and the actual canonical UTF-8 8 MiB request boundary', async () => {
    const event = await hashedCheckpoint(id(103), '2026-12-01T00:00:01.000Z')
    expect(uploadBatch(Array.from({ length: 101 }, () => event))).toHaveLength(MAX_UPLOAD_EVENTS)

    const text = '题'.repeat(5000)
    const questions = Array.from({ length: 100 }, (_, index) => ({
      question_id: id(1000 + index), version: 1, content_hash: 'a'.repeat(64), duration_ms: 0,
      draft: { text },
    }))
    const largeEvents = []
    for (let index = 0; index < 20; index += 1) {
      largeEvents.push(await withValidHash(checkpoint({
        event_id: id(200 + index), aggregate_id: id(300 + index), payload: { questions },
      })))
    }
    const batch = uploadBatch(largeEvents)
    expect(batch.length).toBeGreaterThan(0)
    expect(batch.length).toBeLessThan(largeEvents.length)
    expect(requestUtf8Bytes(batch)).toBeLessThanOrEqual(MAX_UPLOAD_UTF8_BYTES)
    expect(requestUtf8Bytes([...batch, largeEvents[batch.length]!])).toBeGreaterThan(MAX_UPLOAD_UTF8_BYTES)

    const oversized = { ...event, payload: { ...event.payload, extra: 'x'.repeat(MAX_UPLOAD_UTF8_BYTES) } } as typeof event
    expect(new TextEncoder().encode(canonicalJson(oversized)).byteLength).toBeGreaterThan(MAX_UPLOAD_UTF8_BYTES)
    expect(() => uploadBatch([oversized])).toThrow('8 MiB')
  })

  it('syncs practice preferences to another device without changing their hash', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const event = await createEvent({
      ...base,
      event_id: id(105),
      event_hash: undefined,
      event_type: 'practice_preferences.changed',
      aggregate_id: store.ownerUserId,
      payload: { default_subject_id: 'strategy', default_question_count: 200 },
    } as never)
    await store.appendEvents([event])
    const first = new SyncEngine({ store, gateway, autoReconcile: false })
    await first.syncNow()

    const secondStore = await openStore()
    const second = new SyncEngine({ store: secondStore, gateway, autoReconcile: false })
    await second.syncNow()
    expect((await secondStore.getProjection())?.practicePreferences).toEqual(event.payload)
    expect((await secondStore.getAllEvents())[0]?.event_hash).toBe(event.event_hash)
    await Promise.all([first.stop(), second.stop()])
  })

  it('rejects an invalid local event before it can be uploaded', () => {
    expect(StudyEventSchema.safeParse({ ...base, ...checkpoint(), event_id: id(104), payload: { ...checkpoint().payload, extra: 'x'.repeat(4 * 1024 * 1024) } }).success).toBe(false)
  })
})

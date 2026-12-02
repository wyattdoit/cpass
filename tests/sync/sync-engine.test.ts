import { describe, expect, it, vi } from 'vitest'

import type { StudyEvent } from '@/domain/events.ts'
import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { withValidHash } from '../domain/fixtures.ts'
import { FakeEventGateway } from './helpers.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'
import { retryDelayMs } from '@/data/sync/retry.ts'

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (second: number) => `2026-12-01T00:00:${String(second).padStart(2, '0')}.000Z`

async function event(n: number): Promise<StudyEvent> {
  return await hashedCheckpoint(id(n), at(n % 50))
}

describe('resilient synchronization', () => {
  it('uses a strict event_id successor after the overlapping first page at equal server_at', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const [small, middle, large] = await Promise.all([event(1), event(2), event(3)])
    for (const item of [small, middle, large]) gateway.rows.set(item.event_id, { ...item, server_at: at(10) })
    const engine = new SyncEngine({ store, gateway, pageSize: 1, autoReconcile: false })

    await engine.syncNow()
    expect((await store.getAllEvents()).map((item) => item.event_id).sort()).toEqual([small.event_id, middle.event_id, large.event_id].sort())
    expect(gateway.pageCalls[0]).toMatchObject({ after: null, since: '1970-01-01T00:00:00.000Z' })
    expect(gateway.pageCalls[1]?.after).toMatchObject({ server_at: at(10), event_id: small.event_id })
    expect(gateway.pageCalls[1]?.since).toBeNull()
    expect(gateway.pageCalls[2]?.after).toMatchObject({ event_id: middle.event_id })

    await engine.syncNow()
    const lastInitialCall = gateway.pageCalls.findLast((call) => call.since !== null)
    expect(lastInitialCall?.after).toBeNull()
    expect(Date.parse(lastInitialCall?.since ?? '')).toBe(Date.parse(at(10)) - 300_000)
    await engine.stop()
  })

  it('safely retries a lost response and only acknowledges matching read-back rows', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const item = await event(10)
    await store.appendEvents([item])
    gateway.insertFailures = 1
    const engine = new SyncEngine({ store, gateway, autoReconcile: false, scheduleRetries: false })

    await expect(engine.syncNow()).rejects.toThrow('response lost')
    expect(await store.listOutbox()).toHaveLength(1)
    await engine.syncNow()
    expect(gateway.insertCalls).toBe(2)
    expect(gateway.rows.size).toBe(1)
    expect(await store.listOutbox()).toHaveLength(0)
    expect(await store.db.receipts.get(item.event_id)).toMatchObject({ server_at: at(10) })
    await engine.stop()
  })

  it('handles mixed duplicates, quarantines same-ID content conflicts and blocks only the poisoned upload', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const [duplicate, conflict, fresh] = await Promise.all([
      hashedCheckpoint(id(20), at(20), id(120)),
      hashedCheckpoint(id(21), at(21), id(121)),
      hashedCheckpoint(id(22), at(22), id(122)),
    ])
    await store.appendEvents([duplicate, conflict, fresh])
    gateway.rows.set(duplicate.event_id, { ...duplicate, server_at: at(10) })
    const altered = await hashedCheckpoint(conflict.event_id, conflict.client_at)
    const remoteConflict = await withValidHash({ ...altered, payload: { ...altered.payload, remaining_ms: 99 } })
    gateway.rows.set(conflict.event_id, { ...remoteConflict, server_at: at(10) })

    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    await engine.syncNow()
    expect(await store.db.receipts.get(duplicate.event_id)).toBeTruthy()
    expect(await store.db.receipts.get(fresh.event_id)).toBeTruthy()
    expect((await store.listOutbox()).map((row) => row.event_id)).toEqual([conflict.event_id])
    expect(await store.db.quarantine.get(conflict.event_id)).toBeTruthy()
    expect(engine.snapshot().status).toBe('needs_attention')
    await engine.stop()
  })

  it('quarantines a poison event but commits its cursor and continues later pages', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const good = await event(30)
    gateway.rows.set(id(29), { ...good, event_id: id(29), server_at: at(9), event_hash: 'f'.repeat(64) })
    gateway.rows.set(good.event_id, { ...good, server_at: at(10) })
    const engine = new SyncEngine({ store, gateway, pageSize: 1, autoReconcile: false })

    await engine.syncNow()
    expect((await store.getAllEvents()).map((item) => item.event_id)).toEqual([good.event_id])
    expect(await store.db.quarantine.count()).toBe(1)
    expect(await store.getCursor()).toMatchObject({ event_id: good.event_id })
    await engine.stop()
  })

  it('recovers a transaction committed beyond the five-minute overlap by full reconciliation', async () => {
    let now = new Date('2026-12-01T01:10:00.000Z')
    const store = await openStore({ now: () => now })
    const gateway = new FakeEventGateway(store.ownerUserId)
    const anchor = await event(39)
    gateway.rows.set(anchor.event_id, { ...anchor, server_at: '2026-12-01T01:10:00.000Z' })
    const delayed = await event(40)
    const engine = new SyncEngine({ store, gateway, now: () => now, autoReconcile: false })
    await engine.syncNow()
    expect(await store.getAllEvents()).toHaveLength(1)
    now = new Date('2026-12-01T01:20:00.000Z')
    gateway.rows.set(delayed.event_id, { ...delayed, server_at: '2026-12-01T00:59:00.000Z' })
    await engine.syncNow()
    expect(await store.getAllEvents()).toHaveLength(1)

    await engine.reconcileNow()
    expect((await store.getAllEvents()).map((item) => item.event_id).sort()).toEqual([anchor.event_id, delayed.event_id].sort())
    const reconcile = await store.db.meta.get('reconcile')
    expect(reconcile?.value).toMatchObject({ last_full_at: now.toISOString() })
    await engine.stop()
  })

  it('eventually merges events created offline on two devices', async () => {
    const first = await openStore()
    const second = await openStore()
    const gateway = new FakeEventGateway(first.ownerUserId)
    const [a, b] = await Promise.all([event(50), event(51)])
    await first.appendEvents([a])
    await second.appendEvents([b])
    const one = new SyncEngine({ store: first, gateway, autoReconcile: false })
    const two = new SyncEngine({ store: second, gateway, autoReconcile: false })

    await one.syncNow()
    await two.syncNow()
    await one.syncNow()
    for (const store of [first, second]) {
      expect((await store.getAllEvents()).map((item) => item.event_id).sort()).toEqual([a.event_id, b.event_id].sort())
      expect(await store.listOutbox()).toHaveLength(0)
    }
    await Promise.all([one.stop(), two.stop()])
  })

  it('does not let an old upload response acknowledge after stop and account lock', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const item = await event(60)
    await store.appendEvents([item])
    let release!: () => void
    gateway.beforeInsert = () => new Promise<void>((resolve) => { release = resolve })
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    const running = engine.syncNow()
    const rejection = expect(running).rejects.toThrow()
    await vi.waitFor(() => expect(gateway.insertCalls).toBe(1))
    await engine.stop()
    await store.lockAccount()
    release()
    await rejection
    expect(await store.listOutbox().catch(() => [{ event_id: item.event_id }])).toHaveLength(1)
    expect(await store.db.receipts.count()).toBe(0)
  })

  it('uses bounded exponential retry then five-minute retry and per-session checkpoint throttle', async () => {
    expect(retryDelayMs(1, 0)).toBe(1000)
    expect(retryDelayMs(1, 1)).toBe(1200)
    expect(retryDelayMs(2, 0)).toBe(1800)
    expect(retryDelayMs(2, 1)).toBe(2400)
    expect(retryDelayMs(7, 0)).toBe(60_000)
    expect(retryDelayMs(7, 1)).toBe(60_000)
    expect(retryDelayMs(8, 0)).toBe(300_000)
    expect(retryDelayMs(8, 1)).toBe(300_000)
    expect(retryDelayMs(2, 0.5)).toBeGreaterThanOrEqual(1900)
    expect(retryDelayMs(2, 0.5)).toBeLessThanOrEqual(2100)

    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    let now = new Date('2026-12-01T00:00:00.000Z')
    const item = await event(70)
    await store.appendEvents([item])
    const engine = new SyncEngine({ store, gateway, now: () => now, autoReconcile: false })
    await engine.syncNow()
    const second = await event(71)
    await store.appendEvents([second])
    await engine.syncNow('interval')
    expect(gateway.rows.has(second.event_id)).toBe(false)
    now = new Date(now.getTime() + 15_001)
    await engine.syncNow()
    expect(gateway.rows.has(second.event_id)).toBe(true)
    await engine.stop()
  })
})

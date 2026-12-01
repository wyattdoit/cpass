import { describe, expect, it } from 'vitest'

import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { FakeEventGateway } from './helpers.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (second: number) => `2026-12-01T00:00:${String(second).padStart(2, '0')}.000Z`

describe('sync acknowledgement and reconciliation boundaries', () => {
  it('advances overlap scan keys independently of the persisted high-water mark', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const high = await hashedCheckpoint(id(90), at(20))
    gateway.rows.set(high.event_id, { ...high, server_at: '2026-12-01T01:10:00.000Z' })
    const engine = new SyncEngine({ store, gateway, pageSize: 1, autoReconcile: false })
    await engine.syncNow()
    expect(await store.getCursor()).toMatchObject({ event_id: high.event_id })

    const firstScan = await hashedCheckpoint(id(91), at(21))
    const delayedStored = await hashedCheckpoint(id(92), at(22))
    gateway.rows.set(firstScan.event_id, { ...firstScan, server_at: '2026-12-01T01:09:00.000Z' })
    gateway.rows.set(delayedStored.event_id, { ...delayedStored, server_at: '2026-12-01T01:09:30.000Z' })
    gateway.pageCalls.length = 0
    await engine.syncNow()

    expect(gateway.pageCalls[1]?.after).toMatchObject({ event_id: firstScan.event_id, server_at: '2026-12-01T01:09:00.000Z' })
    expect((await store.getAllEvents()).map((event) => event.event_id)).toContain(delayedStored.event_id)
    expect(await store.getCursor()).toMatchObject({ event_id: high.event_id, server_at: '2026-12-01T01:10:00.000Z' })
    await engine.stop()
  })

  it('never acknowledges a row missing from the read-back response', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const event = await hashedCheckpoint(id(80), at(10))
    await store.appendEvents([event])
    gateway.fetchByIds = async () => []
    gateway.fetchPage = async () => []
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    await engine.syncNow()
    expect(await store.db.receipts.count()).toBe(0)
    expect((await store.listOutbox())[0]).toMatchObject({ event_id: event.event_id, status: 'pending' })
    expect(engine.snapshot()).toMatchObject({ status: 'needs_attention', pending: 1 })
    await engine.stop()
  })

  it('rejects acknowledgement when a projection rebuild changes the account generation', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const event = await hashedCheckpoint(id(81), at(11))
    await store.appendEvents([event])
    gateway.beforeInsert = async () => { await store.rebuildProjection() }
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    await expect(engine.syncNow()).rejects.toThrow('generation')
    expect(await store.db.receipts.count()).toBe(0)
    expect((await store.listOutbox())[0]?.status).toBe('pending')
    gateway.beforeInsert = null
    await engine.syncNow()
    expect(await store.db.receipts.count()).toBe(1)
    await engine.stop()
  })

  it('runs full reconciliation again after rebuild and alerts on a missing remote receipt', async () => {
    let now = new Date('2026-12-01T00:00:00.000Z')
    const store = await openStore({ now: () => now })
    const gateway = new FakeEventGateway(store.ownerUserId)
    const event = await hashedCheckpoint(id(82), at(12))
    await store.appendEvents([event])
    const engine = new SyncEngine({ store, gateway, now: () => now })
    await engine.syncNow()
    const first = (await store.getReconcileState()).last_full_at
    expect(first).not.toBeNull()
    now = new Date(now.getTime() + 24 * 60 * 60 * 1000)
    await engine.syncNow()
    expect((await store.getReconcileState()).last_full_at).toBe(now.toISOString())

    gateway.rows.delete(event.event_id)
    await store.rebuildProjection()
    await engine.reconcileNow()
    expect(engine.snapshot().status).toBe('needs_attention')
    expect(engine.snapshot().pending).toBe(0)
    await engine.stop()
  })

  it('quarantines an invalid trailing row and advances by the last legal keyset key', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const good = await hashedCheckpoint(id(83), at(13))
    let call = 0
    gateway.fetchPage = async () => {
      call += 1
      return call === 1 ? [
        { ...good, server_at: at(13) },
        { ...good, event_id: 'not-a-uuid', event_hash: 'f'.repeat(64), server_at: at(14) },
      ] : []
    }
    const engine = new SyncEngine({ store, gateway, pageSize: 2, autoReconcile: false })
    await engine.syncNow()
    expect((await store.getAllEvents()).map((event) => event.event_id)).toEqual([good.event_id])
    expect(await store.db.quarantine.count()).toBe(1)
    expect(await store.getCursor()).toMatchObject({ event_id: good.event_id, server_at: at(13) })
    expect(engine.snapshot().status).toBe('needs_attention')
    await engine.stop()
  })

  it('fails permanently and quarantines when no legal keyset cursor can be constructed', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const event = await hashedCheckpoint(id(84), at(14))
    gateway.fetchPage = async () => [{ ...event, event_id: 'invalid', server_at: 'not-a-time' }]
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    await expect(engine.syncNow()).rejects.toThrow(/keyset|cursor|configuration/i)
    expect(await store.db.quarantine.count()).toBe(1)
    expect(engine.snapshot()).toMatchObject({ status: 'needs_attention', nextRetryAt: null })
    await engine.stop()
  })

  it('persists seen pages across an interrupted reconciliation without false missing receipts', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const [first, second] = await Promise.all([
      hashedCheckpoint(id(85), at(15)),
      hashedCheckpoint(id(86), at(16)),
    ])
    gateway.rows.set(first.event_id, { ...first, server_at: at(15) })
    gateway.rows.set(second.event_id, { ...second, server_at: at(16) })
    const engine = new SyncEngine({ store, gateway, pageSize: 1, autoReconcile: false })
    await engine.syncNow()
    expect(await store.db.receipts.count()).toBe(2)
    let page = 0
    gateway.beforeFetchPage = async () => {
      page += 1
      if (page === 2) throw new Error('reconcile interrupted')
    }
    await expect(engine.reconcileNow()).rejects.toThrow('reconcile interrupted')
    expect((await store.getReconcileState()).last_full_at).toBeNull()

    gateway.beforeFetchPage = null
    const resumed = new SyncEngine({ store, gateway, pageSize: 1, autoReconcile: false })
    await resumed.reconcileNow()
    expect(gateway.pageCalls.at(-2)?.after).toMatchObject({ event_id: first.event_id })
    expect((await store.getReconcileState()).last_full_at).not.toBeNull()
    expect(resumed.snapshot().status).toBe('synced')
    await Promise.all([engine.stop(), resumed.stop()])
  })

  it('keeps missing-receipt attention until a successful full reconciliation clears it', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const event = await hashedCheckpoint(id(87), at(17))
    await store.appendEvents([event])
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    await engine.syncNow()
    const remote = gateway.rows.get(event.event_id)!
    gateway.rows.delete(event.event_id)
    await engine.reconcileNow()
    expect(engine.snapshot().status).toBe('needs_attention')
    await engine.syncNow()
    expect(engine.snapshot().status).toBe('needs_attention')

    gateway.rows.set(event.event_id, remote)
    await engine.reconcileNow()
    expect(engine.snapshot().status).toBe('synced')
    await engine.stop()
  })

  it('marks hash-poison rows found only by an older full-reconcile scan', async () => {
    let now = new Date('2026-12-01T01:10:00.000Z')
    const store = await openStore({ now: () => now })
    const gateway = new FakeEventGateway(store.ownerUserId)
    const anchor = await hashedCheckpoint(id(88), at(18))
    gateway.rows.set(anchor.event_id, { ...anchor, server_at: '2026-12-01T01:10:00.000Z' })
    const engine = new SyncEngine({ store, gateway, now: () => now, autoReconcile: false })
    await engine.syncNow()
    now = new Date('2026-12-01T01:20:00.000Z')
    const poison = await hashedCheckpoint(id(89), at(19))
    gateway.rows.set(poison.event_id, { ...poison, event_hash: 'f'.repeat(64), server_at: '2026-12-01T00:59:00.000Z' })
    await engine.reconcileNow()
    expect(await store.db.quarantine.get(poison.event_id)).toBeTruthy()
    expect(engine.snapshot().status).toBe('needs_attention')
    await engine.stop()
  })
})

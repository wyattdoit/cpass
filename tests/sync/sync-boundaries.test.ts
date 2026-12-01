import { describe, expect, it } from 'vitest'

import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { FakeEventGateway } from './helpers.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (second: number) => `2026-12-01T00:00:${String(second).padStart(2, '0')}.000Z`

describe('sync acknowledgement and reconciliation boundaries', () => {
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
})

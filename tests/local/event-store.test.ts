import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'

import { withValidHash } from '../domain/fixtures.ts'

import { hashedCheckpoint, openStore } from './helpers.ts'

describe('transactional event store', () => {
  it('rolls back event, outbox and projection when a transaction fails', async () => {
    let observed: number[] = []
    const store = await openStore({ faults: { beforeCommit: async () => {
      observed = [await store.db.events.count(), await store.db.outbox.count(), await store.db.projections.count()]
      throw new Error('injected commit failure')
    } } })
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000001', '2026-12-01T00:00:00.000Z')
    await expect(store.appendEvents([event])).rejects.toThrow('injected commit failure')
    expect(observed).toEqual([1, 1, 1])
    expect(await store.getAllEvents()).toHaveLength(0)
    expect(await store.listOutbox()).toHaveLength(0)
    expect(await store.getProjection()).toBeNull()
  })

  it('is idempotent for equal content and quarantines different content without overwriting', async () => {
    const store = await openStore()
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000002', '2026-12-01T00:00:00.000Z')
    await store.appendEvents([event])
    const duplicate = await store.appendEvents([event])
    expect(duplicate).toMatchObject({ inserted: 0, duplicates: 1, conflicts: [] })
    const conflict = await withValidHash({ ...event, payload: { ...event.payload, position: 0, remaining_ms: 1 } })
    const result = await store.appendEvents([conflict])
    expect(result.conflicts).toEqual([event.event_id])
    expect((await store.getAllEvents())[0]?.event_hash).toBe(event.event_hash)
    expect(await store.db.quarantine.count()).toBe(1)
    expect(await store.listOutbox()).toHaveLength(1)
  })

  it('rejects invalid hash and cross-account events before any write', async () => {
    const store = await openStore()
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000003', '2026-12-01T00:00:00.000Z')
    await expect(store.appendEvents([{ ...event, event_hash: 'f'.repeat(64) }])).rejects.toThrow('invalid hash')
    await expect(store.appendEvents([{ ...event, user_id: '20000000-0000-4000-8000-000000000099' }])).rejects.toThrow()
    expect(await store.getAllEvents()).toHaveLength(0)
  })

  it('commits remote events, projection and each page cursor atomically', async () => {
    let fail = true
    const store = await openStore({ faults: { beforeCommit: () => { if (fail) throw new Error('page failed') } } })
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000004', '2026-12-01T00:00:00.000Z')
    const cursor = { server_at: '2026-12-01T00:00:01.000Z', event_id: event.event_id, generation: 1 }
    await expect(store.commitRemotePage([event], cursor)).rejects.toThrow('page failed')
    expect(await store.getCursor()).toBeNull()
    expect(await store.getAllEvents()).toHaveLength(0)
    fail = false
    await store.commitRemotePage([event], cursor)
    expect(await store.getCursor()).toEqual(cursor)
    expect(await store.listOutbox()).toHaveLength(0)
    expect((await store.getProjection())?.validEvents).toHaveLength(1)
  })

  it('advances a repeated remote page cursor and records receipts without duplicating projection', async () => {
    const store = await openStore()
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000050', '2026-12-01T00:00:00.000Z')
    const remote = { ...event, server_at: '2026-12-01T00:00:01.000Z' }
    const firstCursor = { server_at: '2026-12-01T00:00:01.000Z', event_id: event.event_id, generation: 1 }
    const secondCursor = { ...firstCursor, generation: 2 }
    await store.commitRemotePage([remote], firstCursor)
    const projection = await store.getProjection()
    const revision = await store.db.projections.get('current')
    const repeated = await store.commitRemotePage([remote], secondCursor)
    expect(repeated).toMatchObject({ inserted: 0, duplicates: 1 })
    expect(await store.getCursor()).toEqual(secondCursor)
    expect(await store.getAllEvents()).toHaveLength(1)
    expect(await store.getProjection()).toEqual(projection)
    expect((await store.db.projections.get('current'))?.revision).toBe(revision?.revision)
    expect(await store.db.receipts.get(event.event_id)).toMatchObject({ owner_user_id: store.ownerUserId, event_hash: event.event_hash, server_at: remote.server_at })
  })

  it('recovers expired leases on open/list/lease without stealing live leases from another tab', async () => {
    let now = new Date('2026-12-01T00:00:00.000Z')
    const databaseName = 'test-expired-outbox-lease'
    const first = await openStore({ databaseName, now: () => now, leaseTtlMs: 1000 })
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000051', '2026-12-01T00:00:00.000Z')
    await first.appendEvents([event])
    await first.leaseOutbox([event.event_id], '30000000-0000-4000-8000-000000000051')
    now = new Date('2026-12-01T00:00:00.500Z')
    const second = await openStore({ databaseName, now: () => now, leaseTtlMs: 1000 })
    expect((await second.listOutbox())[0]).toMatchObject({ status: 'in_flight', lease_token: '30000000-0000-4000-8000-000000000051' })
    await second.leaseOutbox([event.event_id], '30000000-0000-4000-8000-000000000052')
    expect((await second.db.outbox.get(event.event_id))?.lease_token).toBe('30000000-0000-4000-8000-000000000051')
    now = new Date('2026-12-01T00:00:02.000Z')
    expect((await second.listOutbox())[0]).toMatchObject({ status: 'pending', lease_token: null })
    await second.leaseOutbox([event.event_id], '30000000-0000-4000-8000-000000000052')
    expect((await second.db.outbox.get(event.event_id))?.lease_token).toBe('30000000-0000-4000-8000-000000000052')

    const third = await openStore({ databaseName, now: () => new Date('2026-12-01T00:00:10.000Z'), leaseTtlMs: 1000 })
    expect((await third.db.outbox.get(event.event_id))?.status).toBe('pending')
  })

  it('renews long uploads and rejects old-token release/ack after lease ownership changes', async () => {
    let now = new Date('2026-12-01T00:00:00.000Z')
    const databaseName = 'test-renewed-outbox-lease'
    const first = await openStore({ databaseName, now: () => now, leaseTtlMs: 1000 })
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000052', '2026-12-01T00:00:00.000Z')
    await first.appendEvents([event])
    const oldToken = '30000000-0000-4000-8000-000000000061'
    const newToken = '30000000-0000-4000-8000-000000000062'
    await first.leaseOutbox([event.event_id], oldToken)
    now = new Date('2026-12-01T00:00:00.400Z')
    const second = await openStore({ databaseName, now: () => now, leaseTtlMs: 1000 })
    for (const milliseconds of [400, 800, 1200]) {
      now = new Date(`2026-12-01T00:00:0${milliseconds === 1200 ? '1.200' : `0.${milliseconds}`}Z`)
      await expect(first.renewOutboxLease([event.event_id], oldToken)).resolves.toBe(1)
    }
    expect((await second.listOutbox())[0]).toMatchObject({ status: 'in_flight', lease_token: oldToken })
    now = new Date('2026-12-01T00:00:02.200Z')
    expect((await second.listOutbox())[0]?.status).toBe('pending')
    await second.leaseOutbox([event.event_id], newToken)
    await first.releaseOutboxLease([event.event_id], oldToken)
    await first.acknowledgeUploaded([event.event_id], oldToken)
    expect((await second.db.outbox.get(event.event_id))?.lease_token).toBe(newToken)
    expect(await second.db.receipts.count()).toBe(0)
    await second.acknowledgeUploaded([event.event_id], newToken)
    expect(await second.db.receipts.count()).toBe(1)
  })

  it('merges only pending checkpoints and never loses a newer checkpoint on late acknowledgement', async () => {
    const store = await openStore()
    const a = await hashedCheckpoint('20000000-0000-4000-8000-000000000005', '2026-12-01T00:00:00.000Z')
    const b = await hashedCheckpoint('20000000-0000-4000-8000-000000000006', '2026-12-01T00:00:01.000Z')
    const c = await hashedCheckpoint('20000000-0000-4000-8000-000000000007', '2026-12-01T00:00:02.000Z')
    await store.appendEvents([a])
    await store.leaseOutbox([a.event_id], '30000000-0000-4000-8000-000000000001')
    await store.appendEvents([b])
    expect((await store.listOutbox()).map((row) => row.event_id).sort()).toEqual([a.event_id, b.event_id].sort())
    await store.appendEvents([c])
    expect((await store.listOutbox()).map((row) => row.event_id).sort()).toEqual([a.event_id, c.event_id].sort())
    await store.acknowledgeUploaded([a.event_id], '30000000-0000-4000-8000-000000000001')
    expect((await store.listOutbox()).map((row) => row.event_id)).toEqual([c.event_id])
    expect(await store.getAllEvents()).toHaveLength(3)
  })

  it('keeps the newest pending checkpoint when events arrive out of order', async () => {
    const store = await openStore()
    const older = await hashedCheckpoint('20000000-0000-4000-8000-000000000040', '2026-12-01T00:00:00.000Z')
    const newer = await hashedCheckpoint('20000000-0000-4000-8000-000000000041', '2026-12-01T00:00:01.000Z')
    await store.appendEvents([newer])
    await store.appendEvents([older])
    expect((await store.listOutbox()).map((row) => row.event_id)).toEqual([newer.event_id])
    expect(await store.getAllEvents()).toHaveLength(2)
  })

  it('performs a real full projection rebuild and invalidates stale generations', async () => {
    const store = await openStore()
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000042', '2026-12-01T00:00:00.000Z')
    await store.appendEvents([event])
    const before = await store.db.projections.get('current')
    await store.db.projections.put({ ...before!, value: null })
    const rebuilt = await store.rebuildProjection()
    const after = await store.db.projections.get('current')
    expect(rebuilt.validEvents).toEqual([event])
    expect((await store.getProjection())?.validEvents).toEqual([event])
    expect(after?.generation).toBe((before?.generation ?? 0) + 1)
  })

  it('keeps account databases and records isolated and logout only locks', async () => {
    const a = await openStore()
    const otherUser = '20000000-0000-4000-8000-000000000010'
    const b = await openStore({}, otherUser)
    await a.appendEvents([await hashedCheckpoint('20000000-0000-4000-8000-000000000008', '2026-12-01T00:00:00.000Z')])
    expect(await b.getAllEvents()).toHaveLength(0)
    expect(a.db.databaseName).not.toBe(b.db.databaseName)
    await a.lockAccount()
    expect((await a.identity()).locked).toBe(true)
    expect(await a.db.events.count()).toBe(1)
  })
})

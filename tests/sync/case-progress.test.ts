import { describe, expect, it } from 'vitest'

import { SyncEngine } from '@/data/sync/sync-engine.ts'
import { eventHash } from '@/domain/canonical.ts'
import { StudyEventSchema } from '@/domain/events.ts'
import { ids } from '../domain/fixtures.ts'
import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { FakeEventGateway } from './helpers.ts'

const id = (number: number) => `30000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const clientAt = '2026-12-01T01:00:00.000Z'
const serverAt = '2026-12-01T01:00:01.000Z'

async function caseEvent(eventId = id(1), runId = id(2), deviceId: string = ids.device) {
  const event = {
    user_id: ids.user,
    event_id: eventId,
    event_type: 'case.progress_saved',
    aggregate_id: id(3),
    schema_version: 1,
    client_at: clientAt,
    device_id: deviceId,
    payload: { case_version: 1, run_id: runId, exercise: 'transfer', answers: [['a', 'b']] },
  }
  return { ...event, event_hash: await eventHash(event) }
}

describe('case progress events', () => {
  it('validates snapshots and choice ids', async () => {
    const event = await caseEvent()
    expect(StudyEventSchema.safeParse(event).success).toBe(true)
    for (const answers of [
      [], [['a', 'a']], [['a', 'b'], []], [['a', 'b'], ['a', 'b']], [['a', 'b'], ['too-long-'.repeat(4)]],
      [['not valid']], [['a@']], [['a\n']], [['a', 'b', 'c', 'd', 'e', 'f', 'g']], [['a'], ['b'], ['c']],
    ]) {
      expect(StudyEventSchema.safeParse({ ...event, payload: { ...event.payload, answers } }).success).toBe(false)
    }
    const completed = { ...event, payload: { ...event.payload, answers: [['a', 'b'], ['c']] } }
    expect(StudyEventSchema.safeParse(completed).success).toBe(true)
    expect(StudyEventSchema.safeParse({ ...completed, payload: { ...completed.payload, unknown: true } }).success).toBe(false)
    expect(StudyEventSchema.safeParse({ ...completed, payload: { ...completed.payload, case_version: 2 ** 53 } }).success).toBe(false)
    expect(StudyEventSchema.safeParse({ ...completed, schema_version: 2 }).success).toBe(false)
  })

  it('syncs separate offline runs from two devices without duplicate uploads', async () => {
    const first = await openStore()
    const second = await openStore({ deviceId: id(4) })
    const gateway = new FakeEventGateway(first.ownerUserId)
    const firstEngine = new SyncEngine({ store: first, gateway, autoReconcile: false })
    const secondEngine = new SyncEngine({ store: second, gateway, autoReconcile: false })
    const firstEvent = await caseEvent()
    const secondEvent = await caseEvent(id(5), id(6), id(4))
    await first.appendEvents([firstEvent])
    await second.appendEvents([secondEvent])
    expect(await first.listOutbox()).toHaveLength(1)
    expect(await second.listOutbox()).toHaveLength(1)

    try {
      await firstEngine.syncNow()
      await secondEngine.syncNow()
      await firstEngine.syncNow()
      await secondEngine.syncNow()
      expect([...gateway.rows.keys()]).toEqual([firstEvent.event_id, secondEvent.event_id])
      for (const store of [first, second]) {
        expect((await store.getAllEvents()).map((event) => event.event_id)).toEqual([firstEvent.event_id, secondEvent.event_id])
        expect(await store.listOutbox()).toHaveLength(0)
      }
    } finally {
      await Promise.all([firstEngine.stop(), secondEngine.stop()])
    }
  })

  it('recovers only valid remote case progress quarantined before the upgrade', async () => {
    const databaseName = 'case-progress-old-quarantine'
    const old = await openStore({ databaseName })
    const event = { ...await caseEvent(), server_at: serverAt }
    const badHash = { ...await caseEvent(id(5)), event_hash: 'f'.repeat(64), server_at: serverAt }
    const wrongOwnerEvent = { ...await caseEvent(id(7)), user_id: id(8) }
    const wrongOwner = { ...wrongOwnerEvent, event_hash: await eventHash(wrongOwnerEvent), server_at: serverAt }
    const unrelated = { ...await hashedCheckpoint(id(9), clientAt), server_at: serverAt }
    const localCase = { ...await caseEvent(id(10)), server_at: serverAt }
    const later = { ...unrelated, server_at: '2026-12-01T02:00:00.000Z' }
    const cursor = { server_at: later.server_at, event_id: later.event_id, generation: 0 }
    await old.commitRemotePage([later], cursor)
    await old.db.quarantine.bulkPut([event, badHash, wrongOwner, unrelated, localCase].map((row) => ({
      owner_user_id: old.ownerUserId,
      event_id: row.event_id,
      source: row === localCase ? 'local' : 'sync',
      reason: 'schema_invalid',
      event_hash: row.event_hash,
      existing_event_hash: null,
      event: row,
      quarantined_at: '2026-12-01T02:00:00.000Z',
    })))
    await old.close()

    const upgraded = await openStore({ databaseName })
    expect(await upgraded.getAllEvents()).toContainEqual(event)
    expect(await upgraded.getCursor()).toEqual(cursor)
    expect(await upgraded.listOutbox()).toHaveLength(0)
    expect(await upgraded.db.receipts.get(event.event_id)).toMatchObject({ event_hash: event.event_hash, server_at: serverAt })
    expect(await upgraded.db.quarantine.toCollection().primaryKeys()).toEqual([badHash.event_id, wrongOwner.event_id, unrelated.event_id, localCase.event_id])
    await upgraded.close()

    const reopened = await openStore({ databaseName })
    expect((await reopened.getAllEvents()).map((row) => row.event_id)).toEqual([event.event_id, later.event_id])
  })

  it('defers recovery of a locked account until online verification unlocks the store', async () => {
    const databaseName = 'case-progress-locked-quarantine'
    const old = await openStore({ databaseName })
    const event = { ...await caseEvent(), server_at: serverAt }
    await old.db.quarantine.put({
      owner_user_id: old.ownerUserId,
      event_id: event.event_id,
      source: 'sync',
      reason: 'schema_invalid',
      event_hash: event.event_hash,
      existing_event_hash: null,
      event,
      quarantined_at: serverAt,
    })
    await old.lockAccount()
    await old.close()

    const upgraded = await openStore({ databaseName })
    expect(await upgraded.db.events.count()).toBe(0)
    expect(await upgraded.db.quarantine.count()).toBe(1)
    await upgraded.unlockAccount(serverAt)
    expect(await upgraded.getAllEvents()).toEqual([event])
    expect(await upgraded.db.quarantine.count()).toBe(0)
  })
})

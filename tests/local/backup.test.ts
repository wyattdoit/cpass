import 'fake-indexeddb/auto'

import { describe, expect, it, vi } from 'vitest'

import * as projectionDomain from '@/domain/projection.ts'
import { createEvent } from '@/domain/events.ts'

import { BackupService, MAX_IMPORT_BYTES } from '@/data/local/backup.ts'
import { SessionService } from '@/data/local/session-service.ts'
import { LOCAL_DATABASE_VERSION } from '@/data/local/schema.ts'
import { base, ids, submitted, withValidHash } from '../domain/fixtures.ts'

import { hashedCheckpoint, openStore } from './helpers.ts'

async function backupWithThreeEvents(): Promise<string> {
  const source = await openStore()
  await source.appendEvents([
    await hashedCheckpoint('20000000-0000-4000-8000-000000000020', '2026-12-01T00:00:00.000Z'),
    await withValidHash(submitted({ event_id: '20000000-0000-4000-8000-000000000021' })),
    await hashedCheckpoint('20000000-0000-4000-8000-000000000022', '2026-12-01T00:00:01.000Z', '20000000-0000-4000-8000-000000000023'),
  ])
  const json = await new BackupService(source).exportBackupJson()
  await source.close()
  return json
}

async function createLegacyV1(databaseName: string, event: Awaited<ReturnType<typeof hashedCheckpoint>>): Promise<void> {
  const record = { owner_user_id: ids.user, event_id: event.event_id, event_type: event.event_type, aggregate_id: event.aggregate_id, event_hash: event.event_hash, client_at: event.client_at, event }
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => {
      const keys = { events: 'event_id', outbox: 'event_id', receipts: 'event_id', projections: 'projection_id', meta: 'key', quarantine: 'event_id', import_runs: 'run_id' }
      for (const [name, keyPath] of Object.entries(keys)) request.result.createObjectStore(name, { keyPath })
      request.transaction?.objectStore('events').put(record)
      request.transaction?.objectStore('meta').put({ owner_user_id: ids.user, key: 'identity', value: { kind: 'identity', owner_user_id: ids.user, device_id: ids.device, locked: false, last_verified_at: null } })
    }
    request.onsuccess = () => { request.result.close(); resolve() }
    request.onerror = () => reject(request.error)
  })
}

async function persistedSnapshotEvents(databaseName: string): Promise<{ event_id: string }[]> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`${databaseName}--migration-snapshots`)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  if (!database.objectStoreNames.contains('snapshots')) { database.close(); return [] }
  const rows = await new Promise<{ snapshot: { stores: { events: { event_id: string }[] } } }[]>((resolve, reject) => {
    const request = database.transaction('snapshots', 'readonly').objectStore('snapshots').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  database.close()
  return rows.flatMap((row) => row.snapshot.stores.events ?? [])
}


describe('backup and recovery', () => {
  it('includes nonconflicting events added after file preflight in the locked final projection', async () => {
    const json = await backupWithThreeEvents()
    const store = await openStore()
    const extra = await hashedCheckpoint('20000000-0000-4000-8000-000000000070', '2026-12-01T00:00:02.000Z', '20000000-0000-4000-8000-000000000071')
    const backup = new BackupService(store, { faults: { afterPreflight: async () => { await store.appendEvents([extra]) } } })
    await expect(backup.importBackup(json)).resolves.toMatchObject({ imported: 3, duplicates: 0 })
    expect(await store.getAllEvents()).toHaveLength(4)
    expect((await store.getProjection())?.validEvents).toHaveLength(4)
    expect((await store.db.projections.get('current'))?.event_count).toBe(4)
  })

  it('streams Blob hashing without arrayBuffer and computes the final projection only once', async () => {
    const json = await backupWithThreeEvents()
    const encoded = new TextEncoder().encode(json)
    let streamed = 0
    let textReads = 0
    const file = {
      size: encoded.byteLength,
      stream: () => {
        streamed += 1
        return new ReadableStream<Uint8Array>({ start: (controller) => { controller.enqueue(encoded.slice(0, 20)); controller.enqueue(encoded.slice(20)); controller.close() } })
      },
      text: async () => { textReads += 1; return json },
      arrayBuffer: async () => { throw new Error('arrayBuffer must not be used for Blob imports') },
    } as unknown as Blob
    const store = await openStore()
    const projectionSpy = vi.spyOn(projectionDomain, 'projectEvents')
    const result = await new BackupService(store, { batchSize: 2 }).importBackup(file)
    expect(streamed).toBe(1)
    expect(textReads).toBe(1)
    expect(result.imported).toBe(3)
    expect(projectionSpy).toHaveBeenCalledTimes(1)
    expect((await store.getProjection())?.validEvents).toHaveLength(3)
  })

  it('hides partial projections after batch interruption and resumes only the same file hash', async () => {
    const json = await backupWithThreeEvents()
    const databaseName = 'test-import-interrupted'
    const target = await openStore({ databaseName })
    const backup = new BackupService(target, { batchSize: 2, faults: { afterBatch: (batch) => { if (batch === 1) throw new Error('browser closed') } } })
    await expect(backup.importBackup(json)).rejects.toThrow('browser closed')
    expect(await target.getAllEvents()).toHaveLength(2)
    expect(await target.getProjection()).toBeNull()
    expect((await target.activeImport())?.status).toBe('interrupted')
    await target.close()

    const reopened = await openStore({ databaseName })
    expect(await reopened.getProjection()).toBeNull()
    const tamperedFile = JSON.stringify({ ...JSON.parse(json), exported_at: '2026-12-02T00:00:00.000Z' })
    await expect(new BackupService(reopened).importBackup(tamperedFile)).rejects.toThrow('same backup file')
    const result = await new BackupService(reopened, { batchSize: 2 }).importBackup(json)
    expect(result).toMatchObject({ imported: 1, resumed: true })
    expect(await reopened.getAllEvents()).toHaveLength(3)
    expect(await reopened.activeImport()).toBeNull()
    expect((await reopened.getProjection())?.validEvents).toHaveLength(3)
    expect(await reopened.listOutbox()).toHaveLength(3) // latest checkpoint for each of two sessions + attempt

    const before = await reopened.listOutbox()
    const repeated = await new BackupService(reopened).importBackup(json)
    expect(repeated).toMatchObject({ imported: 0, duplicates: 3 })
    expect(await reopened.listOutbox()).toEqual(before)
  })

  it('serializes concurrent same-ID writes with import preflight and leaves no import writes or marker', async () => {
    const json = await backupWithThreeEvents()
    const original = JSON.parse(json).events[0]
    const conflict = await withValidHash({ ...original, payload: { ...original.payload, remaining_ms: 77 } })
    const store = await openStore()
    let reachPreflight!: () => void
    let releasePreflight!: () => void
    const reached = new Promise<void>((resolve) => { reachPreflight = resolve })
    const gate = new Promise<void>((resolve) => { releasePreflight = resolve })
    const backup = new BackupService(store, { faults: { afterPreflight: async () => { reachPreflight(); await gate } } })
    const importing = backup.importBackup(json)
    await Promise.race([reached, new Promise((_, reject) => setTimeout(() => reject(new Error('afterPreflight hook was not called')), 1000))])
    await store.appendEvents([conflict])
    releasePreflight()
    await expect(importing).rejects.toThrow('content conflicts')
    expect(await store.getAllEvents()).toEqual([conflict])
    expect(await store.db.import_runs.count()).toBe(0)
    expect(await store.db.quarantine.count()).toBe(0)
    expect(await store.listOutbox()).toHaveLength(1)
  })

  it('does not let import finalization or error marking cross a queued logout', async () => {
    const json = await backupWithThreeEvents()
    const store = await openStore()
    let batchDone!: () => void
    let releaseBatch!: () => void
    const reached = new Promise<void>((resolve) => { batchDone = resolve })
    const gate = new Promise<void>((resolve) => { releaseBatch = resolve })
    const backup = new BackupService(store, { batchSize: 3, faults: { afterBatch: async () => { batchDone(); await gate } } })
    const importing = backup.importBackup(json)
    await reached
    const locking = store.lockAccount()
    releaseBatch()
    await expect(importing).rejects.toThrow('locked')
    await locking
    expect((await store.identity()).locked).toBe(true)
    expect((await store.db.import_runs.toArray()).map((run) => run.status)).toEqual(['running'])
    await store.unlockAccount('2026-12-01T00:00:03.000Z')
    await expect(new BackupService(store).importBackup(json)).resolves.toMatchObject({ imported: 0, resumed: true })
    expect(await store.db.import_runs.count()).toBe(0)
    expect((await store.getProjection())?.validEvents).toHaveLength(3)
  })

  it('rejects tampered answers, file conflicts and wrong accounts with zero writes', async () => {
    const json = await backupWithThreeEvents()
    const store = await openStore()
    const backup = new BackupService(store)
    const parsed = JSON.parse(json) as { events: { payload: { answer?: { selected_option: string } } }[] }
    const attempt = parsed.events.find((event) => event.payload.answer)
    if (!attempt?.payload.answer) throw new Error('missing fixture')
    attempt.payload.answer.selected_option = 'B'
    await expect(backup.importBackup(JSON.stringify(parsed))).rejects.toThrow('hash verification')
    expect(await store.getAllEvents()).toHaveLength(0)
    expect(await store.db.import_runs.count()).toBe(0)

    const conflict = JSON.parse(json)
    conflict.events.push(await withValidHash({ ...conflict.events[0], payload: { ...conflict.events[0].payload, position: 0, remaining_ms: 99 } }))
    await expect(backup.importBackup(JSON.stringify(conflict))).rejects.toThrow('content conflicts')
    expect(await store.getAllEvents()).toHaveLength(0)

    await expect(backup.importBackup({ size: MAX_IMPORT_BYTES + 1, arrayBuffer: () => Promise.reject(new Error('must not read')) } as Blob)).rejects.toThrow('100 MiB')
    const other = await openStore({}, '20000000-0000-4000-8000-000000000099')
    await expect(new BackupService(other).importBackup(json)).rejects.toThrow('another account')
    expect(await other.getAllEvents()).toHaveLength(0)
  })

  it('rejects reads, writes, sessions and imports while locked but preserves identity and emergency export', async () => {
    const store = await openStore()
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000060', '2026-12-01T00:00:00.000Z')
    const leaseToken = '30000000-0000-4000-8000-000000000060'
    await store.appendEvents([event])
    await store.leaseOutbox([event.event_id], leaseToken)
    const json = await new BackupService(store).exportBackupJson()
    await store.lockAccount()
    await expect(store.appendEvents([event])).rejects.toThrow('locked')
    await expect(store.getProjection()).rejects.toThrow('locked')
    await expect(store.getAllEvents()).rejects.toThrow('locked')
    await expect(store.listOutbox()).rejects.toThrow('locked')
    await expect(store.leaseOutbox([event.event_id], leaseToken)).rejects.toThrow('locked')
    await expect(store.releaseOutboxLease([event.event_id], leaseToken)).rejects.toThrow('locked')
    await expect(store.acknowledgeUploaded([event.event_id], leaseToken)).rejects.toThrow('locked')
    expect((await store.db.outbox.get(event.event_id))?.status).toBe('in_flight')
    expect(await store.db.receipts.count()).toBe(0)
    const sessions = new SessionService(store)
    await expect(sessions.saveCheckpoint({ session_id: ids.session, questions: [{ question_id: ids.question, duration_ms: 1, draft: null }], position: 0 })).rejects.toThrow('locked')
    await expect(sessions.finalizeSession({ session_id: ids.session, questions: [], reason: 'manual' })).rejects.toThrow('locked')
    await expect(new BackupService(store).importBackup(json)).rejects.toThrow('locked')
    expect((await store.identity()).locked).toBe(true)
    await expect(store.lockAccount()).resolves.toBeUndefined()
    await store.unlockAccount('2026-12-01T00:00:02.000Z')
    expect((await store.identity()).last_verified_at).toBe('2026-12-01T00:00:02.000Z')
    expect(await store.getAllEvents()).toEqual([event])
    expect((await store.listOutbox()).map((row) => row.status)).toEqual(['in_flight'])
    await store.releaseOutboxLease([event.event_id], leaseToken)
    expect((await store.listOutbox()).map((row) => row.status)).toEqual(['pending'])
    await store.leaseOutbox([event.event_id], leaseToken)
    await store.acknowledgeUploaded([event.event_id], leaseToken)
    expect(await store.listOutbox()).toHaveLength(0)
    expect(await store.db.receipts.get(event.event_id)).toMatchObject({ event_id: event.event_id, event_hash: event.event_hash })
  })

  it('requires synchronization/export and confirmation before clearing, while logout preserves data', async () => {
    const store = await openStore()
    await store.appendEvents([await hashedCheckpoint('20000000-0000-4000-8000-000000000030', '2026-12-01T00:00:00.000Z')])
    const backup = new BackupService(store)
    await expect(backup.clearLocalData({ confirmed: true, exportedIds: new Set() })).rejects.toThrow('待同步')
    await expect(backup.clearLocalData({ confirmed: false })).rejects.toThrow('second explicit confirmation')
    const first = await backup.exportBackup()
    const exportedIds = new Set(first.events.map((event) => event.event_id))
    const otherTab = await openStore({ databaseName: store.db.databaseName })
    await otherTab.appendEvents([await hashedCheckpoint('20000000-0000-4000-8000-000000000031', '2026-12-01T00:01:00.000Z')])
    await otherTab.close()
    await expect(backup.clearLocalData({ confirmed: true, exportedIds })).rejects.toThrow('待同步')
    const latest = await backup.exportBackup()
    await backup.logout()
    expect(await store.db.events.count()).toBe(2)
    await backup.clearLocalData({ confirmed: true, exportedIds: new Set(latest.events.map((event) => event.event_id)) })
    expect(store.db.isOpen()).toBe(false)
  })

  it('upgrades a real v1 database non-destructively and persists its complete pre-upgrade snapshot', async () => {
    expect(LOCAL_DATABASE_VERSION).toBe(2)
    const databaseName = 'test-migration-success-v1-v2'
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000032', '2026-12-01T00:00:00.000Z')
    await createLegacyV1(databaseName, event)
    const store = await openStore({ databaseName })
    expect(store.db.verno).toBe(2)
    expect(store.db.readOnly).toBe(false)
    expect(await store.getAllEvents()).toEqual([event])
    expect(await persistedSnapshotEvents(databaseName)).toEqual([expect.objectContaining({ event_id: event.event_id })])
  })

  it('keeps a persistent pre-migration snapshot and exports read-only after injected migration failure', async () => {
    const databaseName = 'test-migration-failure'
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000031', '2026-12-01T00:00:00.000Z')
    await createLegacyV1(databaseName, event)
    const store = await openStore({ databaseName, faults: { duringMigration: () => { throw new Error('injected migration failure') } } })
    expect(store.db.readOnly).toBe(true)
    expect(await store.getAllEvents()).toEqual([event])
    const exported = await new BackupService(store).exportBackup()
    expect(exported.events).toEqual([event])
    expect(exported.device_id).toBe(ids.device)
    expect(await persistedSnapshotEvents(databaseName)).toEqual([expect.objectContaining({ event_id: event.event_id })])
    await expect(store.appendEvents([event])).rejects.toThrow('read-only')
  })

  it('returns emergency read-only export on a blocked v1 upgrade and cancels late opening', async () => {
    const databaseName = 'test-blocked-v1-upgrade'
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000034', '2026-12-01T00:00:00.000Z')
    await createLegacyV1(databaseName, event)
    const holder = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    let blocked = 0
    const store = await openStore({ databaseName, blockedTimeoutMs: 30, onBlocked: () => { blocked += 1 } })
    expect(blocked).toBeGreaterThan(0)
    expect(store.db.readOnly).toBe(true)
    expect((await new BackupService(store).exportBackup()).events).toEqual([event])
    holder.close()
    await new Promise((resolve) => setTimeout(resolve, 100))
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    expect(old.version).toBe(1)
    old.close()
  }, 2000)

  it('exports and restores practice preferences through the existing backup format', async () => {
    const source = await openStore()
    const event = await createEvent({
      ...base,
      event_id: '20000000-0000-4000-8000-000000000040',
      event_hash: undefined,
      event_type: 'practice_preferences.changed',
      aggregate_id: ids.user,
      payload: { default_subject_id: 'financial_management', default_question_count: 100 },
    } as never)
    await source.appendEvents([event])
    const json = await new BackupService(source).exportBackupJson()

    const restored = await openStore()
    await new BackupService(restored).importBackup(json)
    expect((await restored.getProjection())?.practicePreferences).toEqual(event.payload)
  })

  it('leaves the old v1 database intact and exportable when snapshot creation itself fails', async () => {
    const databaseName = 'test-before-snapshot-failure'
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000033', '2026-12-01T00:00:00.000Z')
    await createLegacyV1(databaseName, event)
    const store = await openStore({ databaseName, faults: { beforeMigrationSnapshot: () => { throw new Error('snapshot storage failed') } } })
    expect(store.db.readOnly).toBe(true)
    expect(await store.getAllEvents()).toEqual([event])
    expect((await new BackupService(store).exportBackup()).events).toEqual([event])
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    expect(old.version).toBe(1)
    old.close()
  })
})

import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'

import { BackupService, MAX_IMPORT_BYTES } from '@/data/local/backup.ts'
import { ids, submitted, withValidHash } from '../domain/fixtures.ts'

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

describe('backup and recovery', () => {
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

  it('requires synchronization/export and confirmation before clearing, while logout preserves data', async () => {
    const store = await openStore()
    await store.appendEvents([await hashedCheckpoint('20000000-0000-4000-8000-000000000030', '2026-12-01T00:00:00.000Z')])
    const backup = new BackupService(store)
    await expect(backup.clearLocalData({ confirmed: true, synchronizedOrExported: false })).rejects.toThrow('not synchronized')
    await expect(backup.clearLocalData({ confirmed: false, synchronizedOrExported: true })).rejects.toThrow('second explicit confirmation')
    await backup.logout()
    expect(await store.getAllEvents()).toHaveLength(1)
    await backup.clearLocalData({ confirmed: true, synchronizedOrExported: true })
    expect(store.db.isOpen()).toBe(false)
  })

  it('keeps a pre-migration snapshot and exports read-only after injected migration failure', async () => {
    const databaseName = 'test-migration-failure'
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000031', '2026-12-01T00:00:00.000Z')
    const record = { owner_user_id: ids.user, event_id: event.event_id, event_type: event.event_type, aggregate_id: event.aggregate_id, event_hash: event.event_hash, client_at: event.client_at, event }
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1)
      request.onupgradeneeded = () => {
        const events = request.result.createObjectStore('events', { keyPath: 'event_id' })
        events.put(record)
      }
      request.onsuccess = () => { request.result.close(); resolve() }
      request.onerror = () => reject(request.error)
    })
    const store = await openStore({ databaseName, faults: { duringMigration: () => { throw new Error('injected migration failure') } } })
    expect(store.db.readOnly).toBe(true)
    expect(await store.getAllEvents()).toEqual([event])
    const exported = await new BackupService(store).exportBackup()
    expect(exported.events).toEqual([event])
    expect(exported.user_id).toBe(ids.user)
    await expect(store.appendEvents([event])).rejects.toThrow('read-only')
  })
})

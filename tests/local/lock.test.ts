import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'

import { createIndexedDBLockAdapter } from '@/data/local/lock.ts'
import { hashedCheckpoint, openStore } from './helpers.ts'

describe('shared IndexedDB mutex', () => {
  it('serializes independent simulated tabs without a realm-local Map', async () => {
    const options = { databaseName: 'test-shared-lock-database', leaseMs: 200, heartbeatMs: 50 }
    const firstTab = createIndexedDBLockAdapter(options)
    const secondTab = createIndexedDBLockAdapter(options)
    let active = 0
    let maximumActive = 0
    let completed = 0
    const run = async (adapter: ReturnType<typeof createIndexedDBLockAdapter>) => {
      await Promise.all(Array.from({ length: 4 }, async () => {
        await adapter.request('shared-learning-write', async () => {
          active += 1
          maximumActive = Math.max(maximumActive, active)
          await new Promise((resolve) => setTimeout(resolve, 30))
          active -= 1
          completed += 1
        })
      }))
    }
    await Promise.all([run(firstTab), run(secondTab)])
    expect(completed).toBe(8)
    expect(maximumActive).toBe(1)
    firstTab.close()
    secondTab.close()
  })

  it('fences a paused old holder in the business transaction while only the new holder writes', async () => {
    const databaseName = 'test-fenced-business-writes'
    let heartbeatPaused = false
    const oldLock = createIndexedDBLockAdapter({ databaseName: 'test-fencing-shared-lock', leaseMs: 100, heartbeatMs: 20, shouldHeartbeat: () => !heartbeatPaused })
    const newLock = createIndexedDBLockAdapter({ databaseName: 'test-fencing-shared-lock', leaseMs: 100, heartbeatMs: 20 })
    const oldStore = await openStore({ databaseName, lock: oldLock })
    const newStore = await openStore({ databaseName, lock: newLock })
    const oldEvent = await hashedCheckpoint('20000000-0000-4000-8000-000000000080', '2026-12-01T00:00:00.000Z')
    const newEvent = await hashedCheckpoint('20000000-0000-4000-8000-000000000081', '2026-12-01T00:00:01.000Z', '20000000-0000-4000-8000-000000000082')
    let entered!: () => void
    let resume!: () => void
    const oldEntered = new Promise<void>((resolve) => { entered = resolve })
    const oldGate = new Promise<void>((resolve) => { resume = resolve })
    const oldWrite = oldStore.runExclusive(async (append) => {
      entered()
      await oldGate
      await append([oldEvent])
    })
    await oldEntered
    heartbeatPaused = true
    await newStore.appendEvents([newEvent])
    resume()
    await expect(oldWrite).rejects.toThrow('fenced')
    expect((await newStore.getAllEvents()).map((event) => event.event_id)).toEqual([newEvent.event_id])
    expect(await newStore.db.quarantine.count()).toBe(0)
    oldLock.close()
    newLock.close()
  }, 3000)
})

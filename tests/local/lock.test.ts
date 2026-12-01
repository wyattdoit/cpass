import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'

import { createIndexedDBLockAdapter } from '@/data/local/event-store.ts'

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
})

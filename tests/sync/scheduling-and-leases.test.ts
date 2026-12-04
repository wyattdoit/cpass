import { afterEach, describe, expect, it, vi } from 'vitest'

import type { StudyEvent } from '@/domain/events.ts'
import type { LockAdapter } from '@/data/local/lock.ts'
import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { submitted, withValidHash } from '../domain/fixtures.ts'
import { FakeEventGateway } from './helpers.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (second: number) => `2026-12-01T00:00:${String(second).padStart(2, '0')}.000Z`
const immediateLock: LockAdapter = { request: async (name, callback) => { void name; return await callback({ token: globalThis.crypto.randomUUID() }) } }

async function flushIndexedDb(): Promise<void> {
  for (let index = 0; index < 30; index += 1) await new Promise<void>((resolve) => { setImmediate(resolve) })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('event-driven scheduling and leases', () => {
  it('emits actual newly committed events, but not remote duplicates', async () => {
    const store = await openStore()
    const batches: StudyEvent[][] = []
    store.onNewEvents((events) => { batches.push([...events]) })
    const event = await hashedCheckpoint(id(200), at(1))
    await store.appendEvents([event])
    expect(batches.map((batch) => batch.map((item) => item.event_id))).toEqual([[event.event_id]])
    await store.appendEvents([event])
    expect(batches).toHaveLength(1)
    const fullScan = vi.spyOn(store.db.events, 'toArray')
    await store.commitRemotePage([{ ...event, server_at: at(2) }], { server_at: at(2), event_id: event.event_id, generation: 0 })
    expect(batches).toHaveLength(1)
    expect(fullScan).not.toHaveBeenCalled()
    expect(await store.db.receipts.get(event.event_id)).toBeDefined()
  })

  it('debounces appended events for two seconds and forwards urgent attempts immediately', async () => {
    const store = await openStore({ now: () => new Date(), lock: immediateLock })
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
    const gateway = new FakeEventGateway(store.ownerUserId)
    const engine = new SyncEngine({ store, gateway, now: () => new Date(), autoReconcile: false })
    const unsubscribe = store.onNewEvents((events) => engine.notifyNewEvents(events))
    try {
      const ordinary = await hashedCheckpoint(id(201), at(1))
      await store.appendEvents([ordinary])
      await vi.advanceTimersByTimeAsync(1999)
      await flushIndexedDb()
      expect(gateway.insertCalls).toBe(0)
      await vi.advanceTimersByTimeAsync(1)
      await vi.waitFor(() => expect(engine.snapshot()).toMatchObject({ status: 'synced', pending: 0 }))
      expect(gateway.insertCalls).toBe(1)

      const urgent = await withValidHash(submitted({ event_id: id(202) }))
      await store.appendEvents([urgent])
      await vi.advanceTimersByTimeAsync(0)
      await vi.waitFor(() => expect(gateway.rows.has(urgent.event_id)).toBe(true))
      await vi.waitFor(() => expect(engine.snapshot()).toMatchObject({ status: 'synced', pending: 0 }))
      expect(gateway.insertCalls).toBe(2)
    } finally {
      unsubscribe()
      await engine.stop()
    }
  })

  it('schedules a trailing checkpoint upload at the fifteen-second throttle boundary', async () => {
    const store = await openStore({ now: () => new Date(), lock: immediateLock })
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
    const gateway = new FakeEventGateway(store.ownerUserId)
    const engine = new SyncEngine({ store, gateway, now: () => new Date(), autoReconcile: false })
    const first = await hashedCheckpoint(id(203), at(1))
    await store.appendEvents([first])
    await engine.syncNow()
    const second = await hashedCheckpoint(id(204), at(2))
    await store.appendEvents([second])
    engine.notifyNewEvents([second])
    await vi.advanceTimersByTimeAsync(2000)
    await flushIndexedDb()
    expect(gateway.rows.has(second.event_id)).toBe(false)
    await vi.advanceTimersByTimeAsync(12_999)
    await flushIndexedDb()
    expect(gateway.rows.has(second.event_id)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(gateway.rows.has(second.event_id)).toBe(true))
    await engine.stop()
  })

  it('uploads a recent checkpoint when the user presses sync', async () => {
    const store = await openStore()
    const gateway = new FakeEventGateway(store.ownerUserId)
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    try {
      await store.appendEvents([await hashedCheckpoint(id(209), at(1))])
      await engine.syncNow()
      const latest = await hashedCheckpoint(id(210), at(2))
      await store.appendEvents([latest])
      await engine.syncNow('manual')
      expect(gateway.rows.has(latest.event_id)).toBe(true)
      expect(engine.snapshot().pending).toBe(0)
    } finally {
      await engine.stop()
    }
  })

  it('renews leases throughout a long upload and acknowledges only after read-back', async () => {
    const store = await openStore({ leaseTtlMs: 500 })
    const gateway = new FakeEventGateway(store.ownerUserId)
    gateway.insertDelayMs = 650
    const renew = vi.spyOn(store, 'renewOutboxLease')
    const event = await hashedCheckpoint(id(205), at(5))
    await store.appendEvents([event])
    const engine = new SyncEngine({ store, gateway, now: () => new Date(), autoReconcile: false, leaseRenewMs: 100 })
    const syncing = engine.syncNow()
    await syncing
    expect(renew.mock.calls.length).toBeGreaterThanOrEqual(4)
    expect(await store.db.receipts.get(event.event_id)).toBeTruthy()
    expect(await store.listOutbox()).toHaveLength(0)
    await engine.stop()
  })

  it('pulls remote changes every minute while visible and catches up on return or reconnect', async () => {
    const store = await openStore({ lock: immediateLock })
    const event = await withValidHash(submitted({ event_id: id(211) }))
    const gateway = new FakeEventGateway(store.ownerUserId)
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    let hidden = false
    let online = true
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)

    try {
      engine.start()
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(1)
      gateway.rows.set(event.event_id, { ...event, server_at: at(12) })
      await vi.advanceTimersByTimeAsync(59_999)
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      await vi.waitFor(async () => {
        expect(await store.db.events.get(event.event_id)).toBeDefined()
      })
      expect(gateway.pageCalls).toHaveLength(2)

      hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(60_000)
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(2)

      hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(3)

      online = false
      window.dispatchEvent(new Event('offline'))
      await vi.advanceTimersByTimeAsync(60_000)
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(3)
      expect(engine.snapshot()).toMatchObject({ status: 'offline', consecutiveFailures: 0 })

      online = true
      window.dispatchEvent(new Event('online'))
      await vi.waitFor(() => expect(engine.snapshot().status).toBe('synced'))
      expect(gateway.pageCalls).toHaveLength(4)
    } finally {
      await engine.stop()
    }

    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(60_000)
    await flushIndexedDb()
    expect(gateway.pageCalls).toHaveLength(4)
  })

  it('lets the scheduled retry run when a periodic check arrives during backoff', async () => {
    const store = await openStore({ lock: immediateLock })
    const gateway = new FakeEventGateway(store.ownerUserId)
    const engine = new SyncEngine({ store, gateway, autoReconcile: false, random: () => 0 })
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    try {
      engine.start()
      await vi.advanceTimersByTimeAsync(59_500)
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(1)
      gateway.beforeFetchPage = async () => { throw new Error('network timeout') }
      await expect(engine.syncNow()).rejects.toThrow('network timeout')
      gateway.beforeFetchPage = null

      await vi.advanceTimersByTimeAsync(500)
      window.dispatchEvent(new Event('focus'))
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(2)
      expect(engine.snapshot().nextRetryAt).not.toBeNull()

      await vi.advanceTimersByTimeAsync(500)
      await flushIndexedDb()
      expect(gateway.pageCalls).toHaveLength(3)
      expect(engine.snapshot()).toMatchObject({ status: 'synced', nextRetryAt: null })
    } finally {
      await engine.stop()
    }
  })

  it('single-flights focus, online, sixty-second and manual triggers', async () => {
    const store = await openStore({ lock: immediateLock })
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const gateway = new FakeEventGateway(store.ownerUserId)
    const engine = new SyncEngine({ store, gateway, autoReconcile: false })
    engine.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.waitFor(() => expect(gateway.pageCalls).toHaveLength(1))

    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    gateway.beforeFetchPage = () => gate
    const manual = engine.syncNow('manual')
    await vi.advanceTimersByTimeAsync(0)
    await vi.waitFor(() => expect(gateway.pageCalls).toHaveLength(2))
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('online'))
    const focused = engine.syncNow('focus')
    const online = engine.syncNow('online')
    const anotherManual = engine.syncNow('manual')
    await vi.advanceTimersByTimeAsync(60_000)
    await flushIndexedDb()
    expect(gateway.pageCalls).toHaveLength(2)
    gateway.beforeFetchPage = null
    release()
    await flushIndexedDb()
    await Promise.all([manual, focused, online, anotherManual])
    expect(gateway.pageCalls).toHaveLength(3)
    await engine.stop()
  })

  it('reruns a coalesced trailing request that expires during an in-flight pull', async () => {
    const store = await openStore({ now: () => new Date(), lock: immediateLock })
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
    const gateway = new FakeEventGateway(store.ownerUserId)
    const engine = new SyncEngine({ store, gateway, now: () => new Date(), autoReconcile: false })
    const first = await hashedCheckpoint(id(206), at(6))
    await store.appendEvents([first])
    await engine.syncNow()
    const checkpoint = await hashedCheckpoint(id(207), at(7))
    await store.appendEvents([checkpoint])
    gateway.pageCalls.length = 0

    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let pulls = 0
    let activePulls = 0
    let maximumActivePulls = 0
    gateway.beforeFetchPage = async () => {
      pulls += 1
      activePulls += 1
      maximumActivePulls = Math.max(maximumActivePulls, activePulls)
      if (pulls === 1) await gate
      activePulls -= 1
    }
    const inFlight = engine.syncNow('interval')
    await vi.waitFor(() => expect(gateway.pageCalls).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(15_000)
    await flushIndexedDb()
    expect(gateway.insertCalls).toBe(1)
    expect(gateway.rows.has(checkpoint.event_id)).toBe(false)
    expect(gateway.pageCalls).toHaveLength(1)
    expect(maximumActivePulls).toBe(1)

    release()
    await inFlight
    expect(gateway.rows.has(checkpoint.event_id)).toBe(true)
    expect(gateway.insertCalls).toBe(2)
    expect(gateway.pageCalls).toHaveLength(2)
    expect(maximumActivePulls).toBe(1)
    await engine.stop()
  })

  it('starts an independent flight when a blocked userId request is stopped and replaced', async () => {
    const databaseName = `test-sync-restart-${globalThis.crypto.randomUUID()}`
    const oldStore = await openStore({ databaseName, lock: immediateLock })
    const newStore = await openStore({ databaseName, lock: immediateLock })
    const gateway = new FakeEventGateway(oldStore.ownerUserId)
    const event = await hashedCheckpoint(id(208), at(8))
    await oldStore.appendEvents([event])
    gateway.userDelayMs = 60_000
    const oldEngine = new SyncEngine({ store: oldStore, gateway, autoReconcile: false })
    const oldRunning = oldEngine.syncNow()
    const oldRejection = expect(oldRunning).rejects.toThrow()
    await vi.waitFor(() => expect(gateway.userCalls).toBe(1))

    const stopping = oldEngine.stop()
    gateway.userDelayMs = 0
    const newEngine = new SyncEngine({ store: newStore, gateway, autoReconcile: false })
    const restarted = newEngine.syncNow().then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, error }),
    )
    await stopping
    await oldRejection
    const result = await restarted
    expect(result.ok).toBe(true)
    expect(gateway.userCalls).toBeGreaterThanOrEqual(2)
    expect(newEngine.snapshot().lastSyncedAt).not.toBeNull()
    expect(await newStore.db.receipts.get(event.event_id)).toBeTruthy()
    await newEngine.stop()
  })
})

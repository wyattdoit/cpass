import { canonicalJson, hashableEvent, verifyEventHash } from '@/domain/canonical.ts'
import { StudyEventSchema } from '@/domain/events.ts'
import type { StudyEvent } from '@/domain/events.ts'
import { UuidSchema } from '@/domain/primitives.ts'
import type { LocalEventStore } from '@/data/local/event-store.ts'
import type { SyncCursor } from '@/data/local/schema.ts'
import type { EventGateway, RemotePageQuery } from '@/data/supabase/event-api.ts'

import { uploadBatch } from './batching.ts'
import { classifySyncError, retryDelayMs, SyncFailure } from './retry.ts'

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'needs_attention'
export type SyncTrigger = 'start' | 'new_events' | 'urgent' | 'focus' | 'online' | 'interval' | 'manual' | 'reconcile'

export interface SyncSnapshot {
  status: SyncStatus
  pending: number
  error: string | null
  consecutiveFailures: number
  lastSyncedAt: string | null
  nextRetryAt: string | null
}

export interface SyncEngineOptions {
  store: LocalEventStore
  gateway: EventGateway
  now?: () => Date
  random?: () => number
  pageSize?: number
  autoReconcile?: boolean
  reconcileIntervalMs?: number
  scheduleRetries?: boolean
  leaseRenewMs?: number
  onAuthRequired?: () => void
}

interface PageKey {
  server_at: string
  event_id: string
}

const activeFlights = new Map<string, Promise<void>>()
const urgentTypes = new Set(['attempt.submitted', 'attempt.self_graded', 'session.finalized'])

function abortError(): Error {
  return new DOMException('Synchronization was cancelled', 'AbortError')
}

function pageKey(value: unknown): PageKey {
  if (typeof value !== 'object' || value === null) throw new SyncFailure('Remote page row has no keyset cursor', 'permanent')
  const row = value as Record<string, unknown>
  const eventId = UuidSchema.parse(row['event_id'])
  const serverAt = row['server_at']
  if (typeof serverAt !== 'string' || Number.isNaN(Date.parse(serverAt))) throw new SyncFailure('Remote page row has an invalid server_at', 'permanent')
  return { server_at: serverAt, event_id: eventId }
}

export class SyncEngine {
  private readonly store: LocalEventStore
  private readonly gateway: EventGateway
  private readonly now: () => Date
  private readonly random: () => number
  private readonly pageSize: number
  private readonly autoReconcile: boolean
  private readonly reconcileIntervalMs: number
  private readonly scheduleRetries: boolean
  private readonly leaseRenewMs: number
  private readonly onAuthRequired: (() => void) | undefined
  private readonly listeners = new Set<(snapshot: SyncSnapshot) => void>()
  private readonly checkpointSentAt = new Map<string, number>()
  private active = true
  private started = false
  private epoch = 0
  private controller: AbortController | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private intervalTimer: ReturnType<typeof setInterval> | null = null
  private runHadAttention = false
  private state: SyncSnapshot = { status: 'synced', pending: 0, error: null, consecutiveFailures: 0, lastSyncedAt: null, nextRetryAt: null }
  private readonly onFocus = () => { void this.syncNow('focus').catch(() => {}) }
  private readonly onOnline = () => { void this.syncNow('online').catch(() => {}) }

  constructor(options: SyncEngineOptions) {
    this.store = options.store
    this.gateway = options.gateway
    this.now = options.now ?? (() => new Date())
    this.random = options.random ?? Math.random
    this.pageSize = Math.max(1, Math.min(200, options.pageSize ?? 200))
    this.autoReconcile = options.autoReconcile ?? true
    this.reconcileIntervalMs = options.reconcileIntervalMs ?? 24 * 60 * 60 * 1000
    this.scheduleRetries = options.scheduleRetries ?? true
    this.leaseRenewMs = Math.max(10, options.leaseRenewMs ?? 20_000)
    this.onAuthRequired = options.onAuthRequired
  }

  snapshot(): SyncSnapshot {
    return { ...this.state }
  }

  subscribe(listener: (snapshot: SyncSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot())
    void this.refreshPending()
    return () => { this.listeners.delete(listener) }
  }

  start(): void {
    if (this.started) return
    this.started = true
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', this.onFocus)
      window.addEventListener('online', this.onOnline)
    }
    this.intervalTimer = setInterval(() => { void this.syncNow('interval').catch(() => {}) }, 60_000)
    void this.syncNow('start').catch(() => {})
  }

  notifyNewEvents(events: readonly StudyEvent[]): void {
    if (!this.active) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    const urgent = events.some((event) => urgentTypes.has(event.event_type))
    if (urgent) void this.syncNow('urgent').catch(() => {})
    else this.debounceTimer = setTimeout(() => { void this.syncNow('new_events').catch(() => {}) }, 2000)
  }

  async syncNow(reason: SyncTrigger = 'manual'): Promise<void> {
    if (!this.active) throw abortError()
    const existing = activeFlights.get(this.store.db.databaseName)
    if (existing) return await existing
    const epoch = this.epoch
    const promise = this.execute(reason, epoch).catch(async (error: unknown) => {
      await this.handleFailure(error, epoch)
      throw error
    }).finally(() => {
      if (activeFlights.get(this.store.db.databaseName) === promise) activeFlights.delete(this.store.db.databaseName)
      if (this.epoch === epoch) this.controller = null
    })
    activeFlights.set(this.store.db.databaseName, promise)
    return await promise
  }

  async reconcileNow(): Promise<void> {
    await this.syncNow('reconcile')
  }

  async stop(): Promise<void> {
    this.active = false
    this.epoch += 1
    this.controller?.abort(abortError())
    this.controller = null
    for (const timer of [this.debounceTimer, this.retryTimer]) if (timer) clearTimeout(timer)
    if (this.intervalTimer) clearInterval(this.intervalTimer)
    this.debounceTimer = null
    this.retryTimer = null
    this.intervalTimer = null
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', this.onFocus)
      window.removeEventListener('online', this.onOnline)
    }
    this.started = false
    await this.refreshPending().catch(() => {})
    this.update({ status: 'offline', nextRetryAt: null })
  }

  private assertActive(epoch: number): void {
    if (!this.active || epoch !== this.epoch) throw abortError()
  }

  private async execute(reason: SyncTrigger, epoch: number): Promise<void> {
    this.assertActive(epoch)
    if (typeof navigator !== 'undefined' && !navigator.onLine) throw new SyncFailure('离线，事件待同步', 'offline')
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.runHadAttention = false
    this.controller = new AbortController()
    const signal = this.controller.signal
    this.update({ status: 'syncing', error: null, nextRetryAt: null })
    await this.refreshPending()
    await this.pushAll(reason, epoch, signal)
    this.assertActive(epoch)
    await this.pullIncremental(epoch, signal)
    if (reason === 'reconcile' || await this.reconcileDue()) await this.reconcile(epoch, signal)
    this.assertActive(epoch)
    const pending = await this.refreshPending()
    const timestamp = this.now().toISOString()
    this.update({
      status: this.runHadAttention ? 'needs_attention' : 'synced',
      pending,
      error: this.runHadAttention ? '存在需要处理的冲突、缺失回执或无效事件' : null,
      consecutiveFailures: 0,
      lastSyncedAt: timestamp,
      nextRetryAt: null,
    })
  }

  private async pushAll(reason: SyncTrigger, epoch: number, signal: AbortSignal): Promise<void> {
    const bypassThrottle = reason === 'urgent' || reason === 'reconcile'
    while (true) {
      this.assertActive(epoch)
      const outbox = await this.store.listOutbox()
      const candidates: StudyEvent[] = []
      const nowMs = this.now().getTime()
      for (const row of outbox) {
        if (row.status !== 'pending') continue
        if (await this.store.db.quarantine.get(row.event_id)) {
          this.runHadAttention = true
          continue
        }
        if (!bypassThrottle && row.event_type === 'session.checkpointed') {
          const last = this.checkpointSentAt.get(row.aggregate_id)
          if (last !== undefined && nowMs - last < 15_000) continue
        }
        const record = await this.store.db.events.get(row.event_id)
        if (!record) {
          this.runHadAttention = true
          continue
        }
        const event = StudyEventSchema.parse(record.event)
        if (record.owner_user_id !== this.store.ownerUserId || event.user_id !== this.store.ownerUserId || !await verifyEventHash(event)) {
          throw new SyncFailure('Local event ownership or hash validation failed', 'permanent')
        }
        candidates.push(event)
      }
      if (candidates.length === 0) break
      const batch = uploadBatch(candidates)
      const progressed = await this.pushBatch(batch, epoch, signal)
      if (!progressed) break
    }
  }

  private async pushBatch(events: readonly StudyEvent[], epoch: number, signal: AbortSignal): Promise<boolean> {
    const eventIds = events.map((event) => event.event_id)
    const generation = await this.store.getGeneration()
    if (await this.gateway.userId(signal) !== this.store.ownerUserId) throw new SyncFailure('Supabase user does not match local owner', 'auth')
    this.assertActive(epoch)
    const leaseToken = globalThis.crypto.randomUUID()
    await this.store.leaseOutbox(eventIds, leaseToken)
    const renew = setInterval(() => {
      void this.store.renewOutboxLease(eventIds, leaseToken).then((count) => {
        if (count !== eventIds.length) this.controller?.abort(new Error('Outbox lease ownership changed'))
      }).catch(() => {})
    }, this.leaseRenewMs)
    let acknowledged = 0
    try {
      await this.gateway.insertIgnore(events, signal)
      this.assertActive(epoch)
      if (await this.store.getGeneration() !== generation) throw new SyncFailure('Account generation changed during upload', 'permanent')
      const remoteRows = await this.gateway.fetchByIds(eventIds, signal)
      this.assertActive(epoch)
      const remoteById = new Map<string, unknown>()
      for (const row of remoteRows) {
        const eventId = typeof row === 'object' && row !== null ? (row as Record<string, unknown>)['event_id'] : undefined
        if (typeof eventId === 'string') remoteById.set(eventId, row)
      }
      const accepted: string[] = []
      const poisoned: unknown[] = []
      const serverTimes = new Map<string, string>()
      for (const local of events) {
        const remote = remoteById.get(local.event_id)
        if (remote === undefined) {
          this.runHadAttention = true
          continue
        }
        const parsed = StudyEventSchema.safeParse(remote)
        if (!parsed.success || parsed.data.user_id !== this.store.ownerUserId || !parsed.data.server_at || !await verifyEventHash(parsed.data) || canonicalJson(hashableEvent(parsed.data)) !== canonicalJson(hashableEvent(local))) {
          poisoned.push(remote)
          this.runHadAttention = true
          continue
        }
        accepted.push(local.event_id)
        serverTimes.set(local.event_id, parsed.data.server_at)
      }
      if (poisoned.length > 0) await this.store.quarantineRemoteEvents(poisoned)
      this.assertActive(epoch)
      if (accepted.length > 0) {
        await this.store.acknowledgeUploaded(accepted, leaseToken, this.now().toISOString(), serverTimes, generation)
        acknowledged = accepted.length
        const acceptedSet = new Set(accepted)
        for (const event of events) {
          if (acceptedSet.has(event.event_id) && event.event_type === 'session.checkpointed') this.checkpointSentAt.set(event.aggregate_id, this.now().getTime())
        }
      }
      return acknowledged > 0 || poisoned.length > 0
    } finally {
      clearInterval(renew)
      await this.store.releaseOutboxLease(eventIds, leaseToken).catch(() => {})
    }
  }

  private async pullIncremental(epoch: number, signal: AbortSignal): Promise<void> {
    let cursor = await this.store.getCursor()
    let after: SyncCursor | null = null
    let since: string | null = cursor === null ? '1970-01-01T00:00:00.000Z' : new Date(Math.max(0, Date.parse(cursor.server_at) - 300_000)).toISOString()
    while (true) {
      this.assertActive(epoch)
      const query: RemotePageQuery = { after, since, limit: this.pageSize }
      const rows = await this.gateway.fetchPage(query, signal)
      this.assertActive(epoch)
      if (rows.length === 0) break
      const key = pageKey(rows.at(-1))
      cursor = { ...key, generation: await this.store.getGeneration() }
      const result = await this.store.commitRemotePage(rows, cursor)
      if (result.conflicts.length > 0) this.runHadAttention = true
      if (await this.store.db.quarantine.count() > 0) this.runHadAttention = true
      if (rows.length < this.pageSize) break
      after = cursor
      since = null
    }
  }

  private async reconcileDue(): Promise<boolean> {
    if (!this.autoReconcile) return false
    const state = await this.store.getReconcileState()
    if (state.last_full_at === null || state.scan.completed_generation !== state.generation) return true
    return this.now().getTime() - Date.parse(state.last_full_at) >= this.reconcileIntervalMs
  }

  private async reconcile(epoch: number, signal: AbortSignal): Promise<void> {
    const generation = await this.store.getGeneration()
    const scan = await this.store.beginReconcile(generation)
    let after = scan.cursor
    const seen = new Set<string>()
    while (true) {
      this.assertActive(epoch)
      const rows = await this.gateway.fetchPage({ after, since: null, limit: this.pageSize }, signal)
      this.assertActive(epoch)
      if (rows.length === 0) break
      const key = pageKey(rows.at(-1))
      for (const row of rows) {
        const eventId = typeof row === 'object' && row !== null ? (row as Record<string, unknown>)['event_id'] : undefined
        if (typeof eventId === 'string') seen.add(eventId)
      }
      after = { ...key, generation }
      const result = await this.store.commitReconcilePage(rows, after)
      if (result.conflicts.length > 0) this.runHadAttention = true
      if (rows.length < this.pageSize) break
    }
    this.assertActive(epoch)
    const missingReceipts = await this.store.completeReconcile(generation, seen, this.now().toISOString())
    if (missingReceipts.length > 0) this.runHadAttention = true
  }

  private async handleFailure(error: unknown, epoch: number): Promise<void> {
    if (epoch !== this.epoch || !this.active) return
    const failure = classifySyncError(error)
    const consecutiveFailures = this.state.consecutiveFailures + 1
    const delay = retryDelayMs(consecutiveFailures, this.random())
    const nextRetryAt = this.scheduleRetries && (failure.kind === 'transient' || failure.kind === 'offline') ? new Date(this.now().getTime() + delay).toISOString() : null
    this.update({
      status: failure.kind === 'offline' ? 'offline' : 'needs_attention',
      error: failure.message,
      consecutiveFailures,
      nextRetryAt,
    })
    await this.refreshPending().catch(() => {})
    if (failure.kind === 'auth') this.onAuthRequired?.()
    if (nextRetryAt !== null) {
      if (this.retryTimer) clearTimeout(this.retryTimer)
      this.retryTimer = setTimeout(() => { void this.syncNow('interval').catch(() => {}) }, delay)
    }
  }

  private async refreshPending(): Promise<number> {
    const pending = (await this.store.listOutbox()).length
    this.update({ pending })
    return pending
  }

  private update(patch: Partial<SyncSnapshot>): void {
    this.state = { ...this.state, ...patch }
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
  }
}

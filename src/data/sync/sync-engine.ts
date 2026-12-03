import { canonicalJson, hashableEvent, verifyEventHash } from '@/domain/canonical.ts'
import { StudyEventSchema, SupabaseTimestampSchema } from '@/domain/events.ts'
import type { StudyEvent } from '@/domain/events.ts'
import { UuidSchema } from '@/domain/primitives.ts'
import type { LocalEventStore } from '@/data/local/event-store.ts'
import type { SyncCursor } from '@/data/local/schema.ts'
import { normalizeSupabaseRow, supabaseCursorTimestamp } from '@/data/supabase/event-api.ts'
import type { EventGateway, RemotePageQuery } from '@/data/supabase/event-api.ts'

import { uploadBatch } from './batching.ts'
import { classifySyncError, retryDelayMs, SyncFailure } from './retry.ts'

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'needs_attention'
export type SyncTrigger = 'start' | 'new_events' | 'urgent' | 'focus' | 'online' | 'interval' | 'manual' | 'reconcile'

export interface SyncSnapshot {
  readonly status: SyncStatus
  readonly pending: number
  readonly error: string | null
  readonly consecutiveFailures: number
  readonly lastSyncedAt: string | null
  readonly nextRetryAt: string | null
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

interface ActiveFlight {
  promise: Promise<void>
  pendingReason: SyncTrigger | null
  owner: SyncEngine
  epoch: number
}

const activeFlights = new Map<string, ActiveFlight>()
const urgentTypes = new Set(['attempt.submitted', 'attempt.self_graded', 'session.finalized'])
const syncIntervalMs = 60_000
const offlineMessage = '离线，事件待同步'

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine
}

function mergePendingReason(current: SyncTrigger | null, next: SyncTrigger): SyncTrigger {
  if (current === 'reconcile' || next === 'reconcile') return 'reconcile'
  if (current === 'manual' || next === 'manual') return 'manual'
  if (current === 'urgent' || next === 'urgent') return 'urgent'
  return next
}

function abortError(): Error {
  return new DOMException('Synchronization was cancelled', 'AbortError')
}

function tryPageKey(value: unknown): PageKey | null {
  if (typeof value !== 'object' || value === null) return null
  const row = value as Record<string, unknown>
  const eventId = UuidSchema.safeParse(row['event_id'])
  const serverAt = SupabaseTimestampSchema.safeParse(row['server_at'])
  const cursorAt = supabaseCursorTimestamp(value)
  if (!eventId.success || !serverAt.success || cursorAt === null) return null
  return { server_at: cursorAt, event_id: eventId.data }
}

function fixedPrecisionTimestamp(value: string): string {
  const base = new Date(value).toISOString()
  const fraction = (value.match(/\.(\d+)/)?.[1] ?? '').padEnd(6, '0').slice(0, 6)
  return base.replace(/\.\d{3}Z$/, `.${fraction}Z`)
}

function compareKeys(left: PageKey, right: PageKey): number {
  return fixedPrecisionTimestamp(left.server_at).localeCompare(fixedPrecisionTimestamp(right.server_at)) || left.event_id.localeCompare(right.event_id)
}

function lastLegalPageKey(rows: readonly unknown[], after: PageKey | null): PageKey {
  let previous = after
  let last: PageKey | null = null
  for (const row of rows) {
    const key = tryPageKey(row)
    if (!key) continue
    if (previous && compareKeys(key, previous) <= 0) {
      throw new SyncFailure('Remote keyset configuration returned a non-advancing or out-of-order page', 'permanent')
    }
    last = key
    previous = key
  }
  if (!last) throw new SyncFailure('Remote page has no legal keyset cursor; check gateway/schema configuration', 'permanent')
  return last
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
  private throttleTimer: ReturnType<typeof setTimeout> | null = null
  private throttleDueAt: number | null = null
  private intervalTimer: ReturnType<typeof setInterval> | null = null
  private runHadAttention = false
  private state: SyncSnapshot = Object.freeze({ status: 'synced', pending: 0, error: null, consecutiveFailures: 0, lastSyncedAt: null, nextRetryAt: null })
  private readonly onFocus = () => { this.syncWhenVisible('focus') }
  private readonly onOnline = () => { void this.syncNow('online').catch(() => {}) }
  private readonly onOffline = () => { this.update({ status: 'offline', error: offlineMessage }) }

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
    // React compares snapshots by reference between updates.
    return this.state
  }

  subscribe(listener: (snapshot: SyncSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot())
    void this.refreshPending().catch(() => {})
    return () => { this.listeners.delete(listener) }
  }

  start(): void {
    if (this.started || !this.active) return
    this.started = true
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', this.onFocus)
      window.addEventListener('online', this.onOnline)
      window.addEventListener('offline', this.onOffline)
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onFocus)
    this.intervalTimer = setInterval(() => { this.syncWhenVisible('interval') }, syncIntervalMs)
    void this.syncNow('start').catch(() => {})
  }

  private syncWhenVisible(reason: 'focus' | 'interval'): void {
    if (typeof document !== 'undefined' && document.hidden) return
    if (isOffline()) return
    if (this.retryTimer || activeFlights.has(this.store.db.databaseName)) return
    void this.syncNow(reason).catch(() => {})
  }

  notifyNewEvents(events: readonly StudyEvent[]): void {
    if (!this.active || events.length === 0) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    const urgent = events.some((event) => urgentTypes.has(event.event_type))
    if (urgent) {
      this.debounceTimer = null
      void this.syncNow('urgent').catch(() => {})
    } else {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null
        void this.syncNow('new_events').catch(() => {})
      }, 2000)
    }
  }

  async syncNow(reason: SyncTrigger = 'manual'): Promise<void> {
    if (!this.active) throw abortError()
    const existing = activeFlights.get(this.store.db.databaseName)
    if (existing && existing.owner.active && existing.owner.epoch === existing.epoch) {
      existing.pendingReason = mergePendingReason(existing.pendingReason, reason)
      return await existing.promise
    }
    const epoch = this.epoch
    const flight: ActiveFlight = { promise: Promise.resolve(), pendingReason: null, owner: this, epoch }
    const promise = (async () => {
      let nextReason: SyncTrigger | null = reason
      try {
        while (nextReason !== null && this.active && epoch === this.epoch) {
          const currentReason = nextReason
          nextReason = null
          try {
            await this.execute(currentReason, epoch)
          } catch (error: unknown) {
            await this.handleFailure(error, epoch)
            throw error
          }
          nextReason = flight.pendingReason
          flight.pendingReason = null
        }
      } finally {
        if (activeFlights.get(this.store.db.databaseName) === flight) activeFlights.delete(this.store.db.databaseName)
        if (this.epoch === epoch) this.controller = null
      }
    })()
    flight.promise = promise
    activeFlights.set(this.store.db.databaseName, flight)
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
    for (const timer of [this.debounceTimer, this.retryTimer, this.throttleTimer]) if (timer) clearTimeout(timer)
    if (this.intervalTimer) clearInterval(this.intervalTimer)
    this.debounceTimer = null
    this.retryTimer = null
    this.throttleTimer = null
    this.throttleDueAt = null
    this.intervalTimer = null
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', this.onFocus)
      window.removeEventListener('online', this.onOnline)
      window.removeEventListener('offline', this.onOffline)
    }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onFocus)
    this.started = false
    await this.refreshPending().catch(() => {})
    this.update({ status: 'offline', nextRetryAt: null })
  }

  private assertActive(epoch: number): void {
    if (!this.active || epoch !== this.epoch) throw abortError()
  }

  private async execute(reason: SyncTrigger, epoch: number): Promise<void> {
    this.assertActive(epoch)
    if (isOffline()) throw new SyncFailure(offlineMessage, 'offline')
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
    const persistentAttention = (await this.store.missingReceiptAttention()).length > 0 || await this.store.db.quarantine.count() > 0
    const attention = this.runHadAttention || persistentAttention
    const offline = isOffline()
    this.update({
      status: offline ? 'offline' : attention ? 'needs_attention' : 'synced',
      pending,
      error: offline ? offlineMessage : attention ? '存在需要处理的冲突、缺失回执或无效事件' : null,
      consecutiveFailures: 0,
      lastSyncedAt: this.now().toISOString(),
      nextRetryAt: null,
    })
  }

  private async pushAll(reason: SyncTrigger, epoch: number, signal: AbortSignal): Promise<void> {
    const bypassThrottle = reason === 'manual' || reason === 'urgent' || reason === 'reconcile'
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
          if (last !== undefined && nowMs - last < 15_000) {
            this.scheduleTrailing(last + 15_000)
            continue
          }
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

  private scheduleTrailing(dueAt: number): void {
    if (!this.active || (this.throttleDueAt !== null && this.throttleDueAt <= dueAt)) return
    if (this.throttleTimer) clearTimeout(this.throttleTimer)
    this.throttleDueAt = dueAt
    this.throttleTimer = setTimeout(() => {
      this.throttleTimer = null
      this.throttleDueAt = null
      void this.syncNow('interval').catch(() => {})
    }, Math.max(0, dueAt - this.now().getTime()))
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
      const remoteRows = (await this.gateway.fetchByIds(eventIds, signal)).map(normalizeSupabaseRow)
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
      const rows = (await this.gateway.fetchPage(query, signal)).map(normalizeSupabaseRow)
      this.assertActive(epoch)
      if (rows.length === 0) break
      let key: PageKey
      try {
        key = lastLegalPageKey(rows, after)
      } catch (error) {
        await this.store.quarantineRemoteEvents(rows)
        throw error
      }
      const generation = await this.store.getGeneration()
      let next: SyncCursor = { ...key, generation }
      // The first overlapping page may contain only events older than the
      // existing high-water mark. Never move that mark backwards.
      if (cursor && compareKeys(next, cursor) < 0) next = { ...cursor, generation }
      const quarantinedBefore = await this.store.db.quarantine.count()
      const result = await this.store.commitRemotePage(rows, next)
      if (result.conflicts.length > 0 || await this.store.db.quarantine.count() > quarantinedBefore) this.runHadAttention = true
      cursor = next
      if (rows.length < this.pageSize) break
      // The overlap scan advances by the actual page key. The durable
      // high-water mark may be newer and must never skip an older delayed row.
      after = { ...key, generation: next.generation }
      since = null
    }
  }

  private async reconcileDue(): Promise<boolean> {
    if (!this.autoReconcile) return false
    const state = await this.store.getReconcileState()
    if (state.last_full_at === null || state.scan.in_progress || state.scan.completed_generation !== state.generation) return true
    return this.now().getTime() - Date.parse(state.last_full_at) >= this.reconcileIntervalMs
  }

  private async reconcile(epoch: number, signal: AbortSignal): Promise<void> {
    const generation = await this.store.getGeneration()
    const scan = await this.store.beginReconcile(generation)
    let after = scan.cursor
    while (true) {
      this.assertActive(epoch)
      const rows = (await this.gateway.fetchPage({ after, since: null, limit: this.pageSize }, signal)).map(normalizeSupabaseRow)
      this.assertActive(epoch)
      if (rows.length === 0) break
      let key: PageKey
      try {
        key = lastLegalPageKey(rows, after)
      } catch (error) {
        await this.store.quarantineRemoteEvents(rows)
        throw error
      }
      after = { ...key, generation }
      const quarantinedBefore = await this.store.db.quarantine.count()
      const result = await this.store.commitReconcilePage(rows, after)
      if (result.conflicts.length > 0 || await this.store.db.quarantine.count() > quarantinedBefore) this.runHadAttention = true
      if (rows.length < this.pageSize) break
    }
    this.assertActive(epoch)
    const missingReceipts = await this.store.completeReconcile(generation, this.now().toISOString())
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
    this.state = Object.freeze({ ...this.state, ...patch })
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
  }
}

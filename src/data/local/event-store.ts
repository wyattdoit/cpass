import { canonicalJson, hashableEvent, verifyEventHash } from '@/domain/canonical.ts'
import { CaseProgressSavedSchema, StudyEventSchema } from '@/domain/events.ts'
import type { StudyEvent } from '@/domain/events.ts'
import { UuidSchema } from '@/domain/primitives.ts'
import { projectEvents, compareBusinessOrder } from '@/domain/projection.ts'
import type { Projection } from '@/domain/projection.ts'

import { preferredLockAdapter } from './lock.ts'
import type { LockAdapter, LockHandle } from './lock.ts'
import { LocalLearningDatabase } from './database.ts'
import type { LocalDatabaseOptions } from './database.ts'
import { LOCAL_DATABASE_VERSION, OutboxRecordSchema, SyncCursorSchema } from './schema.ts'
import type { EventRecord, ImportRunRecord, MetaRecord, OutboxRecord, ProjectionRecord, QuarantineRecord, SyncCursor } from './schema.ts'

export interface EventStoreFaults {
  beforeCommit?: () => void | Promise<void>
}

export interface LocalEventStoreOptions extends LocalDatabaseOptions {
  localOnly?: boolean
  deviceId?: string
  lock?: LockAdapter
  faults?: LocalDatabaseOptions['faults'] & EventStoreFaults
  now?: () => Date
  leaseTtlMs?: number
}

export const DEFAULT_OUTBOX_LEASE_TTL_MS = 60_000

export interface AppendOptions {
  source?: 'local' | 'sync' | 'import'
  enqueue?: boolean
  cursor?: SyncCursor | null
  cursorTarget?: 'cursor' | 'reconcile_scan'
  reconcileSeenEventIds?: readonly string[]
  importProgress?: { runId: string; importedEvents: number; completedBatches: number }
}

export interface ImportAppendOptions extends AppendOptions {
  source: 'import'
  importProgress: { runId: string; importedEvents: number; completedBatches: number }
  precomputedProjection: Projection
  finalEventCount: number
}

export interface AppendResult {
  inserted: number
  duplicates: number
  conflicts: string[]
  projection: Projection
}

interface PreparedAppend {
  unique: StudyEvent[]
  accepted: StudyEvent[]
  conflicts: StudyEvent[]
  duplicateCount: number
  projection: Projection
  revision: number
  generation: number
  eventCount: number
}

const identityKey = 'identity' as const
const reconcileKey = 'reconcile' as const
const reconcileScanKey = 'reconcile_scan' as const
const writeLockKey = 'write_lock' as const
const cursorKey = 'cursor' as const

function asRecord(event: StudyEvent): EventRecord {
  return {
    owner_user_id: event.user_id,
    event_id: event.event_id,
    event_type: event.event_type,
    aggregate_id: event.aggregate_id,
    event_hash: event.event_hash,
    client_at: event.client_at,
    event,
  }
}

function eventContent(event: StudyEvent): string {
  return canonicalJson(hashableEvent(event))
}

function defaultReconcile(): Extract<MetaRecord['value'], { kind: 'reconcile' }> {
  return { kind: 'reconcile', last_full_at: null, revision: 0, generation: 0 }
}

function defaultReconcileScan(): Extract<MetaRecord['value'], { kind: 'reconcile_scan' }> {
  return { kind: 'reconcile_scan', scan_id: globalThis.crypto.randomUUID(), cursor: null, started_generation: 0, completed_generation: null, in_progress: false, page_count: 0 }
}

interface RemotePageValidation {
  valid: StudyEvent[]
  quarantine: QuarantineRecord[]
}

interface RemoteQuarantineChanges {
  quarantine?: readonly QuarantineRecord[]
  recover?: boolean
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class LocalEventStore {
  readonly db: LocalLearningDatabase
  readonly ownerUserId: string
  readonly localOnly: boolean
  private readonly lock: LockAdapter
  private readonly faults: EventStoreFaults | undefined
  private readonly now: () => Date
  private readonly leaseTtlMs: number
  private deviceId: string
  private readonly newEventListeners = new Set<(events: readonly StudyEvent[]) => void>()

  private constructor(db: LocalLearningDatabase, options: LocalEventStoreOptions) {
    this.db = db
    this.ownerUserId = db.ownerUserId
    this.localOnly = options.localOnly ?? false
    this.deviceId = UuidSchema.parse(options.deviceId ?? globalThis.crypto.randomUUID())
    this.lock = options.lock ?? preferredLockAdapter()
    this.faults = options.faults
    this.now = options.now ?? (() => new Date())
    this.leaseTtlMs = Math.max(1, options.leaseTtlMs ?? DEFAULT_OUTBOX_LEASE_TTL_MS)
  }

  static async open(ownerUserId: string, options: LocalEventStoreOptions = {}): Promise<LocalEventStore> {
    const db = await new LocalLearningDatabase(ownerUserId, options).openAndRecover()
    const store = new LocalEventStore(db, options)
    if (!db.readOnly) {
      await store.initialize()
      await store.withLock(async (handle) => {
        await store.recoverExpiredOutboxLeases(handle)
        if (!(await store.identity()).locked) await store.recoverCaseProgress(handle)
      })
      const running = await db.import_runs.where('[owner_user_id+status]').equals([store.ownerUserId, 'running']).toArray()
      if (running.length > 0) {
        await store.withLock(async (handle) => {
          await db.transaction('rw', [db.meta, db.import_runs], async () => {
            await store.assertFenced(handle.token)
            for (const run of running) await db.import_runs.put({ ...run, status: 'interrupted', updated_at: store.now().toISOString(), error: 'Import was interrupted; select the same backup file to resume.' })
          })
        })
      }
      const interrupted = await db.import_runs.where('[owner_user_id+status]').equals([store.ownerUserId, 'interrupted']).count()
      if (interrupted > 0) await store.rebuildProjection()
    }
    return store
  }

  private async initialize(): Promise<void> {
    await this.withLock(async (handle) => {
    await this.db.transaction('rw', [this.db.meta, this.db.projections], async () => {
      await this.assertFenced(handle.token)
      const identity = await this.db.meta.get(identityKey)
      if (!identity) {
        await this.db.meta.put({
          owner_user_id: this.ownerUserId,
          key: identityKey,
          value: { kind: 'identity', owner_user_id: this.ownerUserId, device_id: this.deviceId, locked: false, last_verified_at: null },
        })
      } else if (identity.value.kind === 'identity') {
        if (identity.owner_user_id !== this.ownerUserId || identity.value.owner_user_id !== this.ownerUserId) throw new Error('Local database identity belongs to another account')
        this.deviceId = identity.value.device_id
      }
      if (!await this.db.meta.get(reconcileKey)) {
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileKey, value: defaultReconcile() })
      }
      if (!await this.db.meta.get(reconcileScanKey)) {
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileScanKey, value: defaultReconcileScan() })
      }
      if (!await this.db.meta.get(cursorKey)) {
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: cursorKey, value: { kind: 'cursor', cursor: null, updated_at: this.now().toISOString() } })
      }
      if (!await this.db.meta.get('migration')) {
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: 'migration', value: { kind: 'migration', status: 'ready', version: LOCAL_DATABASE_VERSION, error: null } })
      }
    })
    })
  }

  private async assertFenced(token: string): Promise<void> {
    const record = await this.db.meta.get(writeLockKey)
    if (record?.value.kind !== 'write_lock' || record.value.token !== token) throw new Error('Local write fenced: another tab holds the current write token')
  }

  private async withLock<T>(callback: (handle: LockHandle) => Promise<T>): Promise<T> {
    return this.lock.request(`cpa-learning-store:${this.db.databaseName}`, async (handle) => {
      await this.db.transaction('rw', this.db.meta, async () => {
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: writeLockKey, value: { kind: 'write_lock', token: handle.token, acquired_at: this.now().toISOString() } })
      })
      return await callback(handle)
    })
  }

  private async assertUnlocked(): Promise<void> {
    if (this.db.readOnly) throw new Error('Local database is read-only after migration failure')
    const identity = await this.db.meta.get(identityKey)
    if (identity?.value.kind !== 'identity') throw new Error('Local account identity is unavailable')
    if (identity.value.locked) throw new Error('Local account is locked; online Auth verification is required before unlocking')
  }

  async runExclusive<T>(callback: (appendEvents: (input: readonly unknown[], options?: AppendOptions) => Promise<AppendResult>) => Promise<T>): Promise<T> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      let active = true
      // No capability token crosses this boundary: callers only receive this
      // closure, which executes directly in the already-held write lock.
      const append = async (input: readonly unknown[], options: AppendOptions = {}): Promise<AppendResult> => {
        if (!active) throw new Error('Exclusive append capability expired after the lock callback returned')
        return await this.appendEventsLocked(input, options, undefined, handle)
      }
      try {
        return await callback(append)
      } finally {
        active = false
      }
    })
  }

  async runImportExclusive<T>(callback: (appendEvents: (input: readonly unknown[], options: ImportAppendOptions) => Promise<AppendResult>, control: { writeRun: (run: ImportRunRecord) => Promise<void> }) => Promise<T>): Promise<T> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      let active = true
      const append = async (input: readonly unknown[], options: ImportAppendOptions): Promise<AppendResult> => {
        if (!active) throw new Error('Exclusive import append capability expired')
        return await this.appendEventsLocked(input, options, { projection: options.precomputedProjection, eventCount: options.finalEventCount }, handle)
      }
      const control = {
        writeRun: async (run: ImportRunRecord): Promise<void> => {
          if (!active) throw new Error('Exclusive import control capability expired')
          await this.db.transaction('rw', [this.db.meta, this.db.import_runs], async () => {
            await this.assertFenced(handle.token)
            await this.db.import_runs.put(run)
          })
        },
      }
      try {
        return await callback(append, control)
      } finally {
        active = false
      }
    })
  }

  private async prepare(input: readonly unknown[], precomputed?: { projection: Projection; eventCount: number }): Promise<PreparedAppend> {
    const parsed: StudyEvent[] = []
    for (const value of input) {
      const event = StudyEventSchema.parse(value)
      if (event.user_id !== this.ownerUserId) throw new Error(`Event ${event.event_id} belongs to another account`)
      if (!await verifyEventHash(event)) throw new Error(`Event ${event.event_id} has an invalid hash`)
      parsed.push(event)
    }
    if (precomputed) {
      const [reconcileRecord, projectionRecord] = await Promise.all([this.db.meta.get(reconcileKey), this.db.projections.get('current')])
      const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
      const unique = [...parsed].sort(compareBusinessOrder)
      return {
        unique,
        accepted: unique,
        conflicts: [],
        duplicateCount: 0,
        projection: precomputed.projection,
        revision: reconcile.revision,
        generation: projectionRecord?.generation ?? reconcile.generation,
        eventCount: precomputed.eventCount,
      }
    }
    const [records, reconcileRecord, projectionRecord] = await Promise.all([
      this.db.events.bulkGet(parsed.map((event) => event.event_id)),
      this.db.meta.get(reconcileKey),
      this.db.projections.get('current'),
    ])
    const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
    const byId = new Map(records.filter((record) => record !== undefined).map((record) => [record.event_id, record.event]))
    const uniqueById = new Map<string, StudyEvent>()
    const conflicts = new Map<string, StudyEvent>()
    let duplicateCount = 0
    for (const event of parsed) {
      const existing = byId.get(event.event_id) ?? uniqueById.get(event.event_id)
      if (existing) {
        if (eventContent(existing) === eventContent(event)) duplicateCount += 1
        else conflicts.set(event.event_id, event)
        continue
      }
      uniqueById.set(event.event_id, event)
    }
    const unique = [...uniqueById.values()].filter((event) => !conflicts.has(event.event_id)).sort(compareBusinessOrder)
    let projection = projectionRecord?.value
    let eventCount = projectionRecord?.event_count ?? 0
    if (unique.length || !projection || projectionRecord?.revision !== reconcile.revision) {
      const history = (await this.db.events.toArray()).map((record) => record.event)
      projection = await projectEvents([...history, ...unique])
      eventCount = history.length + unique.length
    }
    if (projection.conflictingEventIds.length > 0) throw new Error(`Existing event conflicts prevent projection: ${projection.conflictingEventIds.join(', ')}`)
    return {
      unique,
      accepted: parsed.filter((event) => !conflicts.has(event.event_id)),
      conflicts: [...conflicts.values()],
      duplicateCount,
      projection,
      revision: reconcile.revision,
      generation: projectionRecord?.generation ?? reconcile.generation,
      eventCount,
    }
  }

  async appendEvents(input: readonly unknown[], options: AppendOptions = {}): Promise<AppendResult> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      return await this.appendEventsLocked(input, options, undefined, handle)
    })
  }

  private async appendEventsLocked(input: readonly unknown[], options: AppendOptions = {}, precomputed: { projection: Projection; eventCount: number } | undefined, handle: LockHandle, remote: RemoteQuarantineChanges = {}): Promise<AppendResult> {
    this.db.assertWritable()
    const localWrite = options.enqueue ?? (options.source !== 'sync')
    const enqueue = !this.localOnly && localWrite
    const cursor = options.cursor === undefined ? undefined : options.cursor === null ? null : SyncCursorSchema.parse(options.cursor)
    // All WebCrypto work is deliberately completed before entering Dexie's transaction.
    const prepared = await this.prepare(input, precomputed)
      if (options.source === 'import' && prepared.conflicts.length > 0) {
        throw new Error(`Import encountered concurrent content conflicts: ${prepared.conflicts.map((event) => event.event_id).join(', ')}`)
      }
      const result = await this.db.transaction('rw', [this.db.events, this.db.outbox, this.db.receipts, this.db.projections, this.db.meta, this.db.quarantine, this.db.import_runs], async () => {
        await this.assertFenced(handle.token)
        for (const record of remote.quarantine ?? []) await this.db.quarantine.put(record)
        const reconcileRecord = await this.db.meta.get(reconcileKey)
        const currentProjection = await this.db.projections.get('current')
        const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
        const generation = currentProjection?.generation ?? reconcile.generation
        if (reconcile.revision !== prepared.revision || generation !== prepared.generation) {
          throw new Error('Local store changed while event hashes were being prepared; retry the operation')
        }
        for (const event of prepared.unique) {
          const current = await this.db.events.get(event.event_id)
          if (current && eventContent(current.event) !== eventContent(event)) throw new Error(`Conflicting event ${event.event_id} was committed while preparing this write`)
        }
        for (const event of prepared.conflicts) {
          const current = await this.db.events.get(event.event_id)
          if (!current || eventContent(current.event) === eventContent(event)) throw new Error(`Conflicting event ${event.event_id} changed while preparing this write`)
        }

        for (const event of prepared.conflicts) {
          const existing = await this.db.events.get(event.event_id)
          const quarantine: QuarantineRecord = {
            owner_user_id: this.ownerUserId,
            event_id: event.event_id,
            source: options.source ?? 'local',
            reason: 'content_conflict',
            event_hash: event.event_hash,
            existing_event_hash: existing?.event_hash ?? null,
            event,
            quarantined_at: this.now().toISOString(),
          }
          await this.db.quarantine.put(quarantine)
        }
        if (prepared.unique.length > 0) {
        const activeSessions = new Set(Object.values(prepared.projection.sessions).filter((session) => session.status === 'active').map((session) => session.session_id))
        for (const event of prepared.unique) await this.db.events.put(asRecord(event))
        if (enqueue) {
          for (const event of prepared.unique) {
            if (event.event_type === 'session.checkpointed') {
              const candidates = (await this.db.outbox.where('[owner_user_id+aggregate_id]').equals([this.ownerUserId, event.aggregate_id]).toArray())
                .filter((candidate) => candidate.event_type === 'session.checkpointed' && candidate.status === 'pending')
              let supersededByPending = false
              for (const candidate of candidates) {
                const previous = await this.db.events.get(candidate.event_id)
                if (!previous || previous.event.event_type !== 'session.checkpointed') continue
                if (compareBusinessOrder(previous.event, event) > 0) supersededByPending = true
                else await this.db.outbox.delete(candidate.event_id)
              }
              if (supersededByPending) continue
            }
            const active = event.event_type.startsWith('session.') && activeSessions.has(event.aggregate_id)
            const priority = event.event_type === 'session.finalized' ? 'urgent' : event.event_type === 'session.checkpointed' ? (active ? 'active_checkpoint' : 'checkpoint') : active ? 'urgent' : 'normal'
            await this.db.outbox.put(OutboxRecordSchema.parse({
              owner_user_id: this.ownerUserId,
              event_id: event.event_id,
              aggregate_id: event.aggregate_id,
              event_type: event.event_type,
              status: 'pending',
              lease_token: null,
              leased_at: null,
              attempts: 0,
              active,
              priority,
              created_at: this.now().toISOString(),
              updated_at: this.now().toISOString(),
            }))
          }
        }
        }
        if (prepared.unique.length > 0 || precomputed) {
        const nextRevision = prepared.revision + (prepared.unique.length > 0 ? 1 : 0)
        const projectionRecord: ProjectionRecord = {
          owner_user_id: this.ownerUserId,
          projection_id: 'current',
          revision: nextRevision,
          generation: prepared.generation,
          event_count: prepared.eventCount,
          value: prepared.projection,
        }
        await this.db.projections.put(projectionRecord)
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileKey, value: { ...reconcile, revision: nextRevision, generation: prepared.generation } })
        }
        if (options.source === 'sync') {
          for (const event of prepared.accepted) {
            await this.db.receipts.put({ owner_user_id: this.ownerUserId, event_id: event.event_id, event_hash: event.event_hash, synced_at: this.now().toISOString(), server_at: event.server_at ?? null })
          }
        }
        if (remote.recover) await this.db.quarantine.bulkDelete(prepared.accepted.map((event) => event.event_id))
        if (cursor !== undefined) {
          if (options.cursorTarget === 'reconcile_scan') {
            const record = await this.db.meta.get(reconcileScanKey)
            const scan = record?.value.kind === 'reconcile_scan' ? record.value : defaultReconcileScan()
            if (!scan.in_progress || cursor === null || scan.started_generation !== cursor.generation) throw new Error('Full reconciliation scan is not active for this account generation')
            await this.db.meta.put({
              owner_user_id: this.ownerUserId,
              key: `reconcile_seen:${scan.scan_id}:${scan.page_count}`,
              value: { kind: 'reconcile_seen_page', scan_id: scan.scan_id, page: scan.page_count, event_ids: [...new Set(options.reconcileSeenEventIds ?? [])] },
            })
            await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileScanKey, value: { ...scan, cursor, page_count: scan.page_count + 1 } })
          } else {
            await this.db.meta.put({ owner_user_id: this.ownerUserId, key: cursorKey, value: { kind: 'cursor', cursor, updated_at: this.now().toISOString() } })
          }
        }
        if (options.importProgress) {
          const run = await this.db.import_runs.get(options.importProgress.runId)
          if (!run || run.owner_user_id !== this.ownerUserId || run.status !== 'running') throw new Error('Import run is not active')
          await this.db.import_runs.put({ ...run, imported_events: options.importProgress.importedEvents, completed_batches: options.importProgress.completedBatches, updated_at: this.now().toISOString() })
        }
        await this.faults?.beforeCommit?.()
        return { inserted: prepared.unique.length, duplicates: prepared.duplicateCount, conflicts: prepared.conflicts.map((event) => event.event_id), projection: prepared.projection }
      })
      if (localWrite && options.source !== 'import' && prepared.unique.length > 0) {
        for (const listener of this.newEventListeners) {
          try { listener([...prepared.unique]) } catch { /* Sync listeners are isolated from committed local writes. */ }
        }
      }
      return result
  }

  private async prepareRemotePage(input: readonly unknown[]): Promise<RemotePageValidation> {
    const valid: StudyEvent[] = []
    const quarantine: QuarantineRecord[] = []
    const quarantinedAt = this.now().toISOString()
    for (const value of input) {
      const parsed = StudyEventSchema.safeParse(value)
      const raw = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
      const idCandidate = UuidSchema.safeParse(raw['event_id'])
      const eventId = idCandidate.success ? idCandidate.data : globalThis.crypto.randomUUID()
      if (!parsed.success) {
        quarantine.push({ owner_user_id: this.ownerUserId, event_id: eventId, source: 'sync', reason: 'schema_invalid', event_hash: typeof raw['event_hash'] === 'string' ? raw['event_hash'] : null, existing_event_hash: null, event: value, quarantined_at: quarantinedAt })
        continue
      }
      const event = parsed.data
      if (event.user_id !== this.ownerUserId) {
        quarantine.push({ owner_user_id: this.ownerUserId, event_id: event.event_id, source: 'sync', reason: 'owner_mismatch', event_hash: event.event_hash, existing_event_hash: null, event, quarantined_at: quarantinedAt })
        continue
      }
      if (!await verifyEventHash(event)) {
        quarantine.push({ owner_user_id: this.ownerUserId, event_id: event.event_id, source: 'sync', reason: 'hash_invalid', event_hash: event.event_hash, existing_event_hash: null, event, quarantined_at: quarantinedAt })
        continue
      }
      valid.push(event)
    }
    return { valid, quarantine }
  }

  private async recoverCaseProgress(handle: LockHandle): Promise<void> {
    const quarantined = await this.db.quarantine.where('source').equals('sync').toArray()
    const recovered: StudyEvent[] = []
    for (const record of quarantined) {
      if (record.reason !== 'schema_invalid' || record.owner_user_id !== this.ownerUserId) continue
      const result = CaseProgressSavedSchema.safeParse(record.event)
      if (!result.success) continue
      const event = result.data
      if (!event.server_at || event.user_id !== this.ownerUserId || event.event_id !== record.event_id || event.event_hash !== record.event_hash) continue
      if (await verifyEventHash(event)) recovered.push(event)
    }
    if (recovered.length) await this.appendEventsLocked(recovered, { source: 'sync', enqueue: false }, undefined, handle, { recover: true })
  }

  async quarantineRemoteEvents(events: readonly unknown[]): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.assertUnlocked()
      const preparedRemote = await this.prepareRemotePage(events)
      await this.appendEventsLocked(preparedRemote.valid, { source: 'sync', enqueue: false }, undefined, handle, preparedRemote)
    })
  }

  async commitRemotePage(events: readonly unknown[], cursor: SyncCursor): Promise<AppendResult> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      const preparedRemote = await this.prepareRemotePage(events)
      return await this.appendEventsLocked(preparedRemote.valid, { source: 'sync', enqueue: false, cursor }, undefined, handle, preparedRemote)
    })
  }

  async commitReconcilePage(events: readonly unknown[], cursor: SyncCursor | null): Promise<AppendResult> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      const parsedCursor = cursor === null ? null : SyncCursorSchema.parse(cursor)
      const preparedRemote = await this.prepareRemotePage(events)
      const seenEventIds = events.flatMap((event) => {
        const eventId = typeof event === 'object' && event !== null ? (event as Record<string, unknown>)['event_id'] : undefined
        const parsed = UuidSchema.safeParse(eventId)
        return parsed.success ? [parsed.data] : []
      })
      return await this.appendEventsLocked(preparedRemote.valid, { source: 'sync', enqueue: false, cursor: parsedCursor, cursorTarget: 'reconcile_scan', reconcileSeenEventIds: seenEventIds }, undefined, handle, preparedRemote)
    })
  }

  async getCursor(): Promise<SyncCursor | null> {
    const record = await this.db.meta.get(cursorKey)
    return record?.value.kind === 'cursor' ? record.value.cursor : null
  }

  async getGeneration(): Promise<number> {
    const [reconcileRecord, projectionRecord] = await Promise.all([this.db.meta.get(reconcileKey), this.db.projections.get('current')])
    const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
    return projectionRecord?.generation ?? reconcile.generation
  }

  async getReconcileState(): Promise<Extract<MetaRecord['value'], { kind: 'reconcile' }> & { scan: Extract<MetaRecord['value'], { kind: 'reconcile_scan' }> }> {
    const [reconcileRecord, scanRecord] = await Promise.all([this.db.meta.get(reconcileKey), this.db.meta.get(reconcileScanKey)])
    const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
    const scan = scanRecord?.value.kind === 'reconcile_scan' ? scanRecord.value : defaultReconcileScan()
    return { ...reconcile, scan }
  }

  async beginReconcile(generation: number): Promise<Extract<MetaRecord['value'], { kind: 'reconcile_scan' }>> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      return await this.db.transaction('rw', this.db.meta, async () => {
        await this.assertFenced(handle.token)
        const record = await this.db.meta.get(reconcileScanKey)
        const previous = record?.value.kind === 'reconcile_scan' ? record.value : defaultReconcileScan()
        if (previous.in_progress && previous.started_generation === generation) return previous
        const records = await this.db.meta.where('owner_user_id').equals(this.ownerUserId).toArray()
        for (const item of records) {
          if (item.value.kind === 'reconcile_seen_page' && item.value.scan_id === previous.scan_id) await this.db.meta.delete(item.key)
        }
        const value: Extract<MetaRecord['value'], { kind: 'reconcile_scan' }> = {
          kind: 'reconcile_scan', scan_id: globalThis.crypto.randomUUID(), started_generation: generation,
          completed_generation: previous.completed_generation ?? null, cursor: null, in_progress: true, page_count: 0,
        }
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileScanKey, value })
        return value
      })
    })
  }

  async completeReconcile(generation: number, completedAt = this.now().toISOString()): Promise<string[]> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      return await this.db.transaction('rw', [this.db.meta, this.db.receipts], async () => {
        await this.assertFenced(handle.token)
        const reconcileRecord = await this.db.meta.get(reconcileKey)
        const scanRecord = await this.db.meta.get(reconcileScanKey)
        const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
        const scan = scanRecord?.value.kind === 'reconcile_scan' ? scanRecord.value : defaultReconcileScan()
        if (!scan.in_progress || reconcile.generation !== generation || scan.started_generation !== generation) throw new Error('Account generation changed during full reconciliation')
        const records = await this.db.meta.where('owner_user_id').equals(this.ownerUserId).toArray()
        const pages = records.filter((item) => item.value.kind === 'reconcile_seen_page' && item.value.scan_id === scan.scan_id)
        const seenEventIds = new Set<string>()
        for (const page of pages) {
          if (page.value.kind === 'reconcile_seen_page') for (const eventId of page.value.event_ids) seenEventIds.add(eventId)
        }
        const receipts = await this.db.receipts.where('owner_user_id').equals(this.ownerUserId).toArray()
        const missing = receipts.filter((receipt) => !seenEventIds.has(receipt.event_id)).map((receipt) => receipt.event_id)
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileKey, value: { ...reconcile, last_full_at: completedAt, generation } })
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileScanKey, value: { ...scan, cursor: null, completed_generation: generation, in_progress: false, page_count: 0 } })
        if (missing.length > 0) {
          await this.db.meta.put({ owner_user_id: this.ownerUserId, key: 'sync_attention', value: { kind: 'sync_attention', reason: 'missing_receipts', event_ids: missing, updated_at: completedAt } })
        } else {
          await this.db.meta.delete('sync_attention')
        }
        for (const page of pages) await this.db.meta.delete(page.key)
        return missing
      })
    })
  }

  async missingReceiptAttention(): Promise<readonly string[]> {
    const record = await this.db.meta.get('sync_attention')
    return record?.value.kind === 'sync_attention' && record.value.reason === 'missing_receipts' ? record.value.event_ids : []
  }

  async clearMissingReceiptAttention(): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.assertUnlocked()
      await this.db.transaction('rw', this.db.meta, async () => {
        await this.assertFenced(handle.token)
        await this.db.meta.delete('sync_attention')
      })
    })
  }

  async getProjection(): Promise<Projection | null> {
    await this.assertUnlocked()
    const importing = await this.db.import_runs.where('[owner_user_id+status]').anyOf([this.ownerUserId, 'running'], [this.ownerUserId, 'interrupted']).count()
    if (importing > 0) return null
    const record = await this.db.projections.get('current')
    return record?.value ?? null
  }

  onNewEvents(listener: (events: readonly StudyEvent[]) => void): () => void {
    this.newEventListeners.add(listener)
    return () => { this.newEventListeners.delete(listener) }
  }

  async getAllEvents(): Promise<StudyEvent[]> {
    // Emergency migration export is the only operation allowed to bypass the
    // account lock, and it reads the preserved snapshot rather than the live DB.
    if (this.db.readOnly) return this.db.emergencyEvents().map((record) => record.event)
    await this.assertUnlocked()
    const records = await this.db.events.toArray()
    return records.map((record) => record.event)
  }

  async rebuildProjection(): Promise<Projection> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      const records = await this.db.events.toArray()
      const projection = await projectEvents(records.map((record) => record.event))
      if (projection.invalidEventIds.length > 0 || projection.conflictingEventIds.length > 0) {
        throw new Error('Cannot rebuild from invalid or conflicting local events')
      }
      const reconcileRecord = await this.db.meta.get(reconcileKey)
      const current = await this.db.projections.get('current')
      const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
      await this.db.transaction('rw', [this.db.events, this.db.outbox, this.db.projections, this.db.meta], async () => {
        await this.assertFenced(handle.token)
        const latestMeta = await this.db.meta.get(reconcileKey)
        const latestProjection = await this.db.projections.get('current')
        const latest = latestMeta?.value.kind === 'reconcile' ? latestMeta.value : defaultReconcile()
        if (latest.revision !== reconcile.revision || (latestProjection?.generation ?? latest.generation) !== (current?.generation ?? reconcile.generation)) {
          throw new Error('Local store changed during full projection rebuild')
        }
        const generation = (current?.generation ?? reconcile.generation) + 1
        await this.db.projections.put({ owner_user_id: this.ownerUserId, projection_id: 'current', revision: reconcile.revision, generation, event_count: records.length, value: projection })
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: reconcileKey, value: { ...reconcile, generation } })
      })
      return projection
    })
  }

  private async recoverExpiredOutboxLeases(handle: LockHandle): Promise<void> {
    const now = this.now().getTime()
    const updatedAt = this.now().toISOString()
    await this.db.transaction('rw', [this.db.meta, this.db.outbox], async () => {
      await this.assertFenced(handle.token)
      const rows = await this.db.outbox.where('[owner_user_id+status]').equals([this.ownerUserId, 'in_flight']).toArray()
      for (const row of rows) {
        const leasedAt = row.leased_at === null ? Number.NEGATIVE_INFINITY : Date.parse(row.leased_at)
        if (leasedAt + this.leaseTtlMs > now) continue
        await this.db.outbox.put({ ...row, status: 'pending', lease_token: null, leased_at: null, updated_at: updatedAt })
      }
    })
  }

  async listOutbox(): Promise<OutboxRecord[]> {
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      await this.recoverExpiredOutboxLeases(handle)
      const rows = await this.db.outbox.where('owner_user_id').equals(this.ownerUserId).toArray()
      const ranks = { urgent: 0, normal: 1, active_checkpoint: 2, checkpoint: 3 }
      return rows.sort((left, right) => ranks[left.priority] - ranks[right.priority] || left.updated_at.localeCompare(right.updated_at) || left.event_id.localeCompare(right.event_id))
    })
  }

  async leaseOutbox(eventIds: readonly string[], leaseToken = globalThis.crypto.randomUUID()): Promise<void> {
    this.db.assertWritable()
    const token = UuidSchema.parse(leaseToken)
    await this.withLock(async (handle) => {
      await this.assertUnlocked()
      await this.recoverExpiredOutboxLeases(handle)
      await this.db.transaction('rw', [this.db.meta, this.db.outbox], async () => {
        await this.assertFenced(handle.token)
        for (const eventId of eventIds) {
          const row = await this.db.outbox.get(eventId)
          if (!row || row.owner_user_id !== this.ownerUserId || row.status !== 'pending') continue
          await this.db.outbox.put({ ...row, status: 'in_flight', lease_token: token, leased_at: this.now().toISOString(), attempts: row.attempts + 1, updated_at: this.now().toISOString() })
        }
      })
    })
  }

  async renewOutboxLease(eventIds: readonly string[], leaseToken: string): Promise<number> {
    this.db.assertWritable()
    return this.withLock(async (handle) => {
      await this.assertUnlocked()
      return this.db.transaction('rw', [this.db.meta, this.db.outbox], async () => {
        await this.assertFenced(handle.token)
        const now = this.now()
        let renewed = 0
        for (const eventId of eventIds) {
          const row = await this.db.outbox.get(eventId)
          const leasedAt = row?.leased_at === null || row?.leased_at === undefined ? Number.NEGATIVE_INFINITY : Date.parse(row.leased_at)
          if (!row || row.owner_user_id !== this.ownerUserId || row.status !== 'in_flight' || row.lease_token !== leaseToken || leasedAt + this.leaseTtlMs <= now.getTime()) continue
          await this.db.outbox.put({ ...row, leased_at: now.toISOString(), updated_at: now.toISOString() })
          renewed += 1
        }
        return renewed
      })
    })
  }

  async releaseOutboxLease(eventIds: readonly string[], leaseToken: string): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.assertUnlocked()
      await this.db.transaction('rw', [this.db.meta, this.db.outbox], async () => {
        await this.assertFenced(handle.token)
        for (const eventId of eventIds) {
          const row = await this.db.outbox.get(eventId)
          if (!row || row.owner_user_id !== this.ownerUserId || row.status !== 'in_flight' || row.lease_token !== leaseToken) continue
          await this.db.outbox.put({ ...row, status: 'pending', lease_token: null, leased_at: null, updated_at: this.now().toISOString() })
        }
      })
    })
  }

  async acknowledgeUploaded(eventIds: readonly string[], leaseToken: string, syncedAt = this.now().toISOString(), remoteServerAt?: ReadonlyMap<string, string>, expectedGeneration?: number): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.assertUnlocked()
      await this.db.transaction('rw', [this.db.events, this.db.outbox, this.db.receipts, this.db.quarantine, this.db.meta, this.db.projections], async () => {
        await this.assertFenced(handle.token)
        if (expectedGeneration !== undefined) {
          const reconcileRecord = await this.db.meta.get(reconcileKey)
          const currentProjection = await this.db.projections.get('current')
          const generation = currentProjection?.generation ?? (reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value.generation : 0)
          if (generation !== expectedGeneration) throw new Error('Local account generation changed before acknowledgement')
        }
        for (const eventId of eventIds) {
          const row = await this.db.outbox.get(eventId)
          if (!row || row.owner_user_id !== this.ownerUserId || row.status !== 'in_flight' || row.lease_token !== leaseToken) continue
          const record = await this.db.events.get(eventId)
          if (!record) continue
          await this.db.receipts.put({ owner_user_id: this.ownerUserId, event_id: eventId, event_hash: record.event_hash, synced_at: syncedAt, server_at: remoteServerAt?.get(eventId) ?? record.event.server_at ?? null })
          await this.db.outbox.delete(eventId)
        }
      })
    })
  }

  async lockAccount(): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.db.transaction('rw', this.db.meta, async () => {
        await this.assertFenced(handle.token)
        const record = await this.db.meta.get(identityKey)
        if (record?.value.kind !== 'identity') throw new Error('Missing account identity')
        await this.db.meta.put({ ...record, value: { ...record.value, locked: true } })
      })
    })
  }

  // The Auth layer calls this only after an online account verification. This
  // local module deliberately performs no network request and cannot self-unlock.
  async unlockAccount(verifiedAt: string): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.db.transaction('rw', this.db.meta, async () => {
        await this.assertFenced(handle.token)
        const record = await this.db.meta.get(identityKey)
        if (record?.value.kind !== 'identity') throw new Error('Missing account identity')
        await this.db.meta.put({ ...record, value: { ...record.value, locked: false, last_verified_at: verifiedAt } })
      })
      await this.recoverCaseProgress(handle)
    })
  }

  async identity(): Promise<{ owner_user_id: string; device_id: string; locked: boolean; last_verified_at: string | null }> {
    const record = await this.db.meta.get(identityKey)
    if (record?.value.kind !== 'identity') throw new Error('Missing account identity')
    return record.value
  }

  async finalizeImport(runId: string): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.assertUnlocked()
      await this.db.transaction('rw', [this.db.import_runs, this.db.projections, this.db.meta], async () => {
        await this.assertFenced(handle.token)
        const run = await this.db.import_runs.get(runId)
        if (!run || run.owner_user_id !== this.ownerUserId || run.status !== 'running') throw new Error('Import run is not active')
        const projection = await this.db.projections.get('current')
        if (!projection?.value) throw new Error('Import final projection is unavailable')
        await this.db.import_runs.delete(runId)
      })
    })
  }

  async markImportInterrupted(runId: string, error: unknown): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async (handle) => {
      await this.assertUnlocked()
      await this.db.transaction('rw', [this.db.import_runs, this.db.meta], async () => {
        await this.assertFenced(handle.token)
        const run = await this.db.import_runs.get(runId)
        if (run?.owner_user_id === this.ownerUserId) {
          await this.db.import_runs.put({ ...run, status: 'interrupted', updated_at: this.now().toISOString(), error: error instanceof Error ? error.message : String(error) })
        }
      })
    })
  }

  async activeImport(): Promise<ImportRunRecord | null> {
    return await this.db.import_runs.where('[owner_user_id+status]').anyOf([this.ownerUserId, 'running'], [this.ownerUserId, 'interrupted']).first() ?? null
  }

  async clearLocalData(exportedIds?: ReadonlySet<string>): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async () => {
      const pending = await this.db.outbox.where('owner_user_id').equals(this.ownerUserId).primaryKeys()
      const missing = pending.filter((id) => !exportedIds?.has(id))
      if (missing.length > 0) throw new Error(`仍有 ${missing.length} 条待同步记录未备份，请先同步或重新导出备份。`)
      await this.db.delete()
    })
  }

  async close(): Promise<void> {
    await this.db.closeAndForget()
  }
}

export const createLocalEventStore = LocalEventStore.open
export { errorMessage as localErrorMessage }

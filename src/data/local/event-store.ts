import { canonicalJson, hashableEvent, verifyEventHash } from '@/domain/canonical.ts'
import { StudyEventSchema } from '@/domain/events.ts'
import type { StudyEvent } from '@/domain/events.ts'
import { UuidSchema } from '@/domain/primitives.ts'
import { projectEvents, compareBusinessOrder } from '@/domain/projection.ts'
import type { Projection } from '@/domain/projection.ts'

import { LocalLearningDatabase } from './database.ts'
import type { LocalDatabaseOptions } from './database.ts'
import { LOCAL_DATABASE_VERSION, OutboxRecordSchema, SyncCursorSchema } from './schema.ts'
import type { EventRecord, ImportRunRecord, MetaRecord, OutboxRecord, ProjectionRecord, QuarantineRecord, SyncCursor } from './schema.ts'

export interface LockAdapter {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>
}

const fallbackLocks = new Map<string, Promise<void>>()

function fallbackLock(name: string): LockAdapter {
  return {
    async request<T>(_name: string, callback: () => Promise<T>): Promise<T> {
      const previous = fallbackLocks.get(name) ?? Promise.resolve()
      let release!: () => void
      const current = new Promise<void>((resolve) => { release = resolve })
      const queued = previous.then(() => current)
      fallbackLocks.set(name, queued)
      await previous
      try {
        return await callback()
      } finally {
        release()
        if (fallbackLocks.get(name) === queued) fallbackLocks.delete(name)
      }
    },
  }
}

function navigatorLocks(): LockAdapter | null {
  const locks = globalThis.navigator?.locks
  if (!locks) return null
  return {
    request: async <T>(name: string, callback: () => Promise<T>): Promise<T> => await locks.request(name, callback),
  }
}

export interface EventStoreFaults {
  beforeCommit?: () => void | Promise<void>
}

export interface LocalEventStoreOptions extends LocalDatabaseOptions {
  deviceId?: string
  lock?: LockAdapter
  faults?: LocalDatabaseOptions['faults'] & EventStoreFaults
  now?: () => Date
}

export interface AppendOptions {
  source?: 'local' | 'sync' | 'import'
  enqueue?: boolean
  cursor?: SyncCursor | null
  importProgress?: { runId: string; importedEvents: number; completedBatches: number }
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
  existingEvents: StudyEvent[]
  projection: Projection
  revision: number
  generation: number
}

const identityKey = 'identity' as const
const reconcileKey = 'reconcile' as const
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class LocalEventStore {
  readonly db: LocalLearningDatabase
  readonly ownerUserId: string
  private readonly lock: LockAdapter
  private readonly faults: EventStoreFaults | undefined
  private readonly now: () => Date
  private deviceId: string

  private constructor(db: LocalLearningDatabase, options: LocalEventStoreOptions) {
    this.db = db
    this.ownerUserId = db.ownerUserId
    this.deviceId = UuidSchema.parse(options.deviceId ?? globalThis.crypto.randomUUID())
    this.lock = options.lock ?? navigatorLocks() ?? fallbackLock(db.databaseName)
    this.faults = options.faults
    this.now = options.now ?? (() => new Date())
  }

  static async open(ownerUserId: string, options: LocalEventStoreOptions = {}): Promise<LocalEventStore> {
    const db = await new LocalLearningDatabase(ownerUserId, options).openAndRecover()
    const store = new LocalEventStore(db, options)
    if (!db.readOnly) {
      await store.initialize()
      const interrupted = await db.import_runs.where('[owner_user_id+status]').equals([store.ownerUserId, 'interrupted']).count()
      if (interrupted > 0) await store.rebuildProjection()
    }
    return store
  }

  private async initialize(): Promise<void> {
    await this.db.transaction('rw', [this.db.meta, this.db.projections], async () => {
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
      if (!await this.db.meta.get(cursorKey)) {
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: cursorKey, value: { kind: 'cursor', cursor: null, updated_at: this.now().toISOString() } })
      }
      if (!await this.db.meta.get('migration')) {
        await this.db.meta.put({ owner_user_id: this.ownerUserId, key: 'migration', value: { kind: 'migration', status: 'ready', version: LOCAL_DATABASE_VERSION, error: null } })
      }
    })
  }

  private async withLock<T>(callback: () => Promise<T>): Promise<T> {
    return this.lock.request(`cpa-learning-store:${this.db.databaseName}`, callback)
  }

  private async assertUnlocked(): Promise<void> {
    if (this.db.readOnly) throw new Error('Local database is read-only after migration failure')
    const identity = await this.db.meta.get(identityKey)
    if (identity?.value.kind !== 'identity') throw new Error('Local account identity is unavailable')
    if (identity.value.locked) throw new Error('Local account is locked; online Auth verification is required before unlocking')
  }

  async runExclusive<T>(callback: (appendEvents: (input: readonly unknown[], options?: AppendOptions) => Promise<AppendResult>) => Promise<T>): Promise<T> {
    this.db.assertWritable()
    return this.withLock(async () => {
      await this.assertUnlocked()
      let active = true
      // No capability token crosses this boundary: callers only receive this
      // closure, which executes directly in the already-held write lock.
      const append = async (input: readonly unknown[], options: AppendOptions = {}): Promise<AppendResult> => {
        if (!active) throw new Error('Exclusive append capability expired after the lock callback returned')
        return await this.appendEventsLocked(input, options)
      }
      try {
        return await callback(append)
      } finally {
        active = false
      }
    })
  }

  private async prepare(input: readonly unknown[]): Promise<PreparedAppend> {
    const parsed: StudyEvent[] = []
    for (const value of input) {
      const event = StudyEventSchema.parse(value)
      if (event.user_id !== this.ownerUserId) throw new Error(`Event ${event.event_id} belongs to another account`)
      if (!await verifyEventHash(event)) throw new Error(`Event ${event.event_id} has an invalid hash`)
      parsed.push(event)
    }
    const [records, reconcileRecord, projectionRecord] = await Promise.all([
      this.db.events.toArray(),
      this.db.meta.get(reconcileKey),
      this.db.projections.get('current'),
    ])
    const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
    const byId = new Map(records.map((record) => [record.event_id, record.event]))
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
    const existingEvents = records.map((record) => record.event)
    const projection = await projectEvents([...existingEvents, ...unique])
    if (projection.conflictingEventIds.length > 0) throw new Error(`Existing event conflicts prevent projection: ${projection.conflictingEventIds.join(', ')}`)
    return {
      unique,
      accepted: parsed.filter((event) => !conflicts.has(event.event_id)),
      conflicts: [...conflicts.values()],
      duplicateCount,
      existingEvents,
      projection,
      revision: reconcile.revision,
      generation: projectionRecord?.generation ?? reconcile.generation,
    }
  }

  async appendEvents(input: readonly unknown[], options: AppendOptions = {}): Promise<AppendResult> {
    this.db.assertWritable()
    return this.withLock(async () => {
      await this.assertUnlocked()
      return await this.appendEventsLocked(input, options)
    })
  }

  private async appendEventsLocked(input: readonly unknown[], options: AppendOptions = {}): Promise<AppendResult> {
    this.db.assertWritable()
    const enqueue = options.enqueue ?? (options.source !== 'sync')
    const cursor = options.cursor === undefined ? undefined : options.cursor === null ? null : SyncCursorSchema.parse(options.cursor)
    // All WebCrypto work is deliberately completed before entering Dexie's transaction.
    const prepared = await this.prepare(input)
      if (options.source === 'import' && prepared.conflicts.length > 0) {
        throw new Error(`Import encountered concurrent content conflicts: ${prepared.conflicts.map((event) => event.event_id).join(', ')}`)
      }
      return this.db.transaction('rw', [this.db.events, this.db.outbox, this.db.receipts, this.db.projections, this.db.meta, this.db.quarantine, this.db.import_runs], async () => {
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
        const nextRevision = prepared.revision + 1
        const projectionRecord: ProjectionRecord = {
          owner_user_id: this.ownerUserId,
          projection_id: 'current',
          revision: nextRevision,
          generation: prepared.generation,
          event_count: prepared.existingEvents.length + prepared.unique.length,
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
        if (cursor !== undefined) {
          await this.db.meta.put({ owner_user_id: this.ownerUserId, key: cursorKey, value: { kind: 'cursor', cursor, updated_at: this.now().toISOString() } })
        }
        if (options.importProgress) {
          const run = await this.db.import_runs.get(options.importProgress.runId)
          if (!run || run.owner_user_id !== this.ownerUserId || run.status !== 'running') throw new Error('Import run is not active')
          await this.db.import_runs.put({ ...run, imported_events: options.importProgress.importedEvents, completed_batches: options.importProgress.completedBatches, updated_at: this.now().toISOString() })
        }
        await this.faults?.beforeCommit?.()
        return { inserted: prepared.unique.length, duplicates: prepared.duplicateCount, conflicts: prepared.conflicts.map((event) => event.event_id), projection: prepared.projection }
      })
  }

  async commitRemotePage(events: readonly unknown[], cursor: SyncCursor): Promise<AppendResult> {
    return this.appendEvents(events, { source: 'sync', enqueue: false, cursor })
  }

  async getCursor(): Promise<SyncCursor | null> {
    const record = await this.db.meta.get(cursorKey)
    return record?.value.kind === 'cursor' ? record.value.cursor : null
  }

  async getProjection(): Promise<Projection | null> {
    await this.assertUnlocked()
    const importing = await this.db.import_runs.where('[owner_user_id+status]').anyOf([this.ownerUserId, 'running'], [this.ownerUserId, 'interrupted']).count()
    if (importing > 0) return null
    const record = await this.db.projections.get('current')
    return record?.value ?? null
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
    return this.withLock(async () => {
      const records = await this.db.events.toArray()
      const projection = await projectEvents(records.map((record) => record.event))
      if (projection.invalidEventIds.length > 0 || projection.conflictingEventIds.length > 0) {
        throw new Error('Cannot rebuild from invalid or conflicting local events')
      }
      const reconcileRecord = await this.db.meta.get(reconcileKey)
      const current = await this.db.projections.get('current')
      const reconcile = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : defaultReconcile()
      await this.db.transaction('rw', [this.db.events, this.db.outbox, this.db.projections, this.db.meta], async () => {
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

  async listOutbox(): Promise<OutboxRecord[]> {
    return this.withLock(async () => {
      await this.assertUnlocked()
      const rows = await this.db.outbox.where('owner_user_id').equals(this.ownerUserId).toArray()
      const ranks = { urgent: 0, normal: 1, active_checkpoint: 2, checkpoint: 3 }
      return rows.sort((left, right) => ranks[left.priority] - ranks[right.priority] || left.updated_at.localeCompare(right.updated_at) || left.event_id.localeCompare(right.event_id))
    })
  }

  async leaseOutbox(eventIds: readonly string[], leaseToken = globalThis.crypto.randomUUID()): Promise<void> {
    this.db.assertWritable()
    const token = UuidSchema.parse(leaseToken)
    await this.withLock(async () => {
      await this.assertUnlocked()
      await this.db.transaction('rw', this.db.outbox, async () => {
        for (const eventId of eventIds) {
          const row = await this.db.outbox.get(eventId)
          if (!row || row.owner_user_id !== this.ownerUserId || row.status !== 'pending') continue
          await this.db.outbox.put({ ...row, status: 'in_flight', lease_token: token, leased_at: this.now().toISOString(), attempts: row.attempts + 1, updated_at: this.now().toISOString() })
        }
      })
    })
  }

  async releaseOutboxLease(eventIds: readonly string[], leaseToken: string): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async () => {
      await this.assertUnlocked()
      await this.db.transaction('rw', this.db.outbox, async () => {
        for (const eventId of eventIds) {
          const row = await this.db.outbox.get(eventId)
          if (!row || row.owner_user_id !== this.ownerUserId || row.status !== 'in_flight' || row.lease_token !== leaseToken) continue
          await this.db.outbox.put({ ...row, status: 'pending', lease_token: null, leased_at: null, updated_at: this.now().toISOString() })
        }
      })
    })
  }

  async acknowledgeUploaded(eventIds: readonly string[], leaseToken: string, syncedAt = this.now().toISOString()): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async () => {
      await this.assertUnlocked()
      await this.db.transaction('rw', [this.db.events, this.db.outbox, this.db.receipts, this.db.quarantine], async () => {
        for (const eventId of eventIds) {
          const row = await this.db.outbox.get(eventId)
          if (!row || row.owner_user_id !== this.ownerUserId || row.status !== 'in_flight' || row.lease_token !== leaseToken) continue
          const record = await this.db.events.get(eventId)
          if (!record) continue
          await this.db.receipts.put({ owner_user_id: this.ownerUserId, event_id: eventId, event_hash: record.event_hash, synced_at: syncedAt, server_at: record.event.server_at ?? null })
          await this.db.outbox.delete(eventId)
        }
      })
    })
  }

  async lockAccount(): Promise<void> {
    this.db.assertWritable()
    await this.withLock(async () => {
      await this.db.transaction('rw', this.db.meta, async () => {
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
    await this.withLock(async () => {
      await this.db.transaction('rw', this.db.meta, async () => {
        const record = await this.db.meta.get(identityKey)
        if (record?.value.kind !== 'identity') throw new Error('Missing account identity')
        await this.db.meta.put({ ...record, value: { ...record.value, locked: false, last_verified_at: verifiedAt } })
      })
    })
  }

  async identity(): Promise<{ owner_user_id: string; device_id: string; locked: boolean; last_verified_at: string | null }> {
    const record = await this.db.meta.get(identityKey)
    if (record?.value.kind !== 'identity') throw new Error('Missing account identity')
    return record.value
  }

  async activeImport(): Promise<ImportRunRecord | null> {
    return await this.db.import_runs.where('[owner_user_id+status]').anyOf([this.ownerUserId, 'running'], [this.ownerUserId, 'interrupted']).first() ?? null
  }

  async close(): Promise<void> {
    await this.db.closeAndForget()
  }
}

export const createLocalEventStore = LocalEventStore.open
export { errorMessage as localErrorMessage }

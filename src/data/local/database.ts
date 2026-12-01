import Dexie from 'dexie'
import type { Table } from 'dexie'

import { UuidSchema } from '@/domain/primitives.ts'

import { LOCAL_DATABASE_VERSION } from './schema.ts'
import type { EventRecord, ImportRunRecord, MetaRecord, OutboxRecord, ProjectionRecord, QuarantineRecord, ReceiptRecord } from './schema.ts'

export function localDatabaseName(userId: string): string {
  return `cpa-learning-${encodeURIComponent(UuidSchema.parse(userId))}`
}

export interface LocalDatabaseFaults {
  beforeMigrationSnapshot?: () => void | Promise<void>
  duringMigration?: () => void | Promise<void>
}

export interface LocalDatabaseOptions {
  databaseName?: string
  faults?: LocalDatabaseFaults
  blockedTimeoutMs?: number
  onBlocked?: () => void
}

interface NativeSnapshot {
  databaseName: string
  version: number
  capturedAt: string
  stores: Record<string, unknown[]>
}

const stores = {
  events: '&event_id, owner_user_id, [owner_user_id+event_type+aggregate_id], client_at, event_hash',
  outbox: '&event_id, owner_user_id, [owner_user_id+aggregate_id], [owner_user_id+status], updated_at',
  receipts: '&event_id, owner_user_id, event_hash, synced_at',
  projections: '&projection_id, owner_user_id, revision, generation',
  meta: '&key, owner_user_id',
  quarantine: '&event_id, owner_user_id, source, quarantined_at',
  import_runs: '&run_id, owner_user_id, [owner_user_id+status], updated_at',
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'))
  })
}

async function readNativeSnapshot(databaseName: string, onlyIfVersionBelow?: number): Promise<NativeSnapshot | null> {
  const database = await requestResult(indexedDB.open(databaseName))
  if (database.version === 0 || (onlyIfVersionBelow !== undefined && database.version >= onlyIfVersionBelow)) {
    database.close()
    return null
  }
  try {
    const names = [...database.objectStoreNames]
    if (names.length === 0) return { databaseName, version: database.version, capturedAt: new Date().toISOString(), stores: {} }
    const transaction = database.transaction(names, 'readonly')
    const values = await Promise.all(names.map(async (name) => [name, await requestResult(transaction.objectStore(name).getAll())] as const))
    await transactionDone(transaction)
    return { databaseName, version: database.version, capturedAt: new Date().toISOString(), stores: Object.fromEntries(values) }
  } finally {
    database.close()
  }
}

async function saveNativeSnapshot(snapshot: NativeSnapshot): Promise<void> {
  const snapshotName = `${snapshot.databaseName}--migration-snapshots`
  const request = indexedDB.open(snapshotName)
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains('snapshots')) request.result.createObjectStore('snapshots', { keyPath: 'key' })
  }
  const database = await requestResult(request)
  const transaction = database.transaction('snapshots', 'readwrite')
  transaction.objectStore('snapshots').put({ key: `${snapshot.version}-${snapshot.capturedAt}`, owner_user_id: snapshot.databaseName, snapshot })
  await transactionDone(transaction)
  database.close()
}

async function probeUpgradeBlocked(databaseName: string, targetVersion: number, timeoutMs: number, onBlocked?: () => void): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false
    let upgradeStarted = false
    const request = indexedDB.open(databaseName, targetVersion)
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('IndexedDB upgrade blocked by another open connection; entered read-only recovery mode'))
    }, timeoutMs)
    const succeed = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    request.onblocked = () => onBlocked?.()
    request.onupgradeneeded = () => {
      upgradeStarted = true
      // This is only a cancellation-safe probe. Abort even after a timeout so a
      // late success can never silently upgrade the preserved old database.
      request.transaction?.abort()
    }
    request.onsuccess = () => {
      request.result.close()
      succeed()
    }
    request.onerror = () => {
      request.result?.close()
      if (settled) return
      if (upgradeStarted && request.error?.name === 'AbortError') succeed()
      else {
        settled = true
        clearTimeout(timer)
        reject(request.error ?? new Error('IndexedDB upgrade probe failed'))
      }
    }
  })
}

export class LocalLearningDatabase extends Dexie {
  readonly events!: Table<EventRecord, string>
  readonly outbox!: Table<OutboxRecord, string>
  readonly receipts!: Table<ReceiptRecord, string>
  readonly projections!: Table<ProjectionRecord, string>
  readonly meta!: Table<MetaRecord, string>
  readonly quarantine!: Table<QuarantineRecord, string>
  readonly import_runs!: Table<ImportRunRecord, string>
  readonly ownerUserId: string
  readonly databaseName: string
  readOnly = false
  migrationError: string | null = null
  private emergencySnapshot: NativeSnapshot | null = null
  private readonly faults: LocalDatabaseOptions['faults']
  private readonly blockedTimeoutMs: number
  private readonly onBlocked: (() => void) | undefined

  constructor(ownerUserId: string, options: LocalDatabaseOptions = {}) {
    const owner = UuidSchema.parse(ownerUserId)
    super(options.databaseName ?? localDatabaseName(owner))
    this.ownerUserId = owner
    this.databaseName = this.name
    this.faults = options.faults
    this.blockedTimeoutMs = Math.max(1, options.blockedTimeoutMs ?? 5000)
    this.onBlocked = options.onBlocked
    this.on('blocked', () => this.onBlocked?.())
    this.version(1).stores(stores)
    this.version(2).stores(stores).upgrade(async () => {
      await this.faults?.duringMigration?.()
    })
  }

  async openAndRecover(): Promise<this> {
    try {
      const previous = await readNativeSnapshot(this.databaseName, LOCAL_DATABASE_VERSION)
      if (previous && previous.version < LOCAL_DATABASE_VERSION) {
        await this.faults?.beforeMigrationSnapshot?.()
        await saveNativeSnapshot(previous)
        this.emergencySnapshot = previous
        await probeUpgradeBlocked(this.databaseName, LOCAL_DATABASE_VERSION, this.blockedTimeoutMs, this.onBlocked)
      }
      await this.open()
      const interrupted = await this.import_runs.where('[owner_user_id+status]').equals([this.ownerUserId, 'running']).toArray()
      if (interrupted.length > 0) {
        const now = new Date().toISOString()
        await this.transaction('rw', this.import_runs, async () => {
          for (const run of interrupted) {
            await this.import_runs.put({ ...run, status: 'interrupted', updated_at: now, error: 'Import was interrupted; select the same backup file to resume.' })
          }
        })
      }
    } catch (error) {
      this.migrationError = error instanceof Error ? error.message : String(error)
      this.readOnly = true
      this.close()
      this.emergencySnapshot ??= await readNativeSnapshot(this.databaseName).catch(() => null)
    }
    return this
  }

  assertWritable(): void {
    if (this.readOnly) throw new Error(`Local database is read-only after migration failure: ${this.migrationError ?? 'unknown error'}`)
  }

  emergencyTable<T>(table: keyof NativeSnapshot['stores']): T[] {
    return (this.emergencySnapshot?.stores[table] ?? []) as T[]
  }

  emergencyEvents(): EventRecord[] {
    return this.emergencyTable<EventRecord>('events').filter((value) => typeof value === 'object' && value !== null && 'event' in value)
  }

  async closeAndForget(): Promise<void> {
    this.close()
  }
}

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

import { canonicalJson, hashableEvent, verifyEventHash } from '@/domain/canonical.ts'
import type { StudyEvent } from '@/domain/events.ts'
import { projectEvents } from '@/domain/projection.ts'
import type { Projection } from '@/domain/projection.ts'

import type { LocalEventStore } from './event-store.ts'
import { BackupSchema, MAX_IMPORT_BYTES } from './schema.ts'
import type { ImportRunRecord, LocalBackup, MetaRecord, OutboxRecord } from './schema.ts'

export type BackupInput = string | Blob | Uint8Array

export interface ImportPreflight {
  fileHash: string
  byteLength: number
  eventCount: number
  newEventCount: number
  duplicateCount: number
  from: string | null
  to: string | null
  events: StudyEvent[]
  finalProjection: Projection
  finalEventCount: number
}

export interface ImportResult {
  fileHash: string
  imported: number
  duplicates: number
  batches: number
  resumed: boolean
}

export interface BackupFaults {
  afterPreflight?: () => void | Promise<void>
  afterBatch?: (completedBatches: number) => void | Promise<void>
}

export interface BackupOptions {
  batchSize?: number
  now?: () => Date
  faults?: BackupFaults
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new BackupPreflightError('Backup is not valid UTF-8 JSON')
  }
}

async function hashStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const hash = sha256.create()
  const reader = stream.getReader()
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      hash.update(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }
  return bytesToHex(hash.digest())
}

async function readBackup(input: BackupInput): Promise<{ decoded: unknown; fileHash: string; byteLength: number }> {
  if (typeof input === 'string') {
    const bytes = new TextEncoder().encode(input)
    if (bytes.byteLength > MAX_IMPORT_BYTES) throw new Error('Backup exceeds the 100 MiB import limit')
    return { decoded: parseJson(input), fileHash: bytesToHex(sha256(bytes)), byteLength: bytes.byteLength }
  }
  if (input instanceof Uint8Array) {
    if (input.byteLength > MAX_IMPORT_BYTES) throw new Error('Backup exceeds the 100 MiB import limit')
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(input)
    } catch {
      throw new BackupPreflightError('Backup is not valid UTF-8 JSON')
    }
    return { decoded: parseJson(text), fileHash: bytesToHex(sha256(input)), byteLength: input.byteLength }
  }
  if (input.size > MAX_IMPORT_BYTES) throw new Error('Backup exceeds the 100 MiB import limit')
  if (typeof input.stream === 'function') {
    // Hash chunks first, then release them before Blob.text() creates the JSON
    // string. This avoids simultaneously retaining arrayBuffer + text + hash copy.
    const fileHash = await hashStream(input.stream())
    return { decoded: parseJson(await input.text()), fileHash, byteLength: input.size }
  }
  const bytes = new Uint8Array(await input.arrayBuffer())
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new BackupPreflightError('Backup is not valid UTF-8 JSON')
  }
  return { decoded: parseJson(text), fileHash: bytesToHex(sha256(bytes)), byteLength: bytes.byteLength }
}

function content(event: StudyEvent): string {
  return canonicalJson(hashableEvent(event))
}

export class BackupPreflightError extends Error {
  constructor(message: string, readonly conflicts: string[] = []) {
    super(message)
    this.name = 'BackupPreflightError'
  }
}

export class BackupService {
  private readonly batchSize: number
  private readonly now: () => Date
  private readonly faults: BackupFaults | undefined

  constructor(readonly store: LocalEventStore, options: BackupOptions = {}) {
    this.batchSize = Math.max(1, Math.floor(options.batchSize ?? 100))
    this.now = options.now ?? (() => new Date())
    this.faults = options.faults
  }

  async exportBackup(): Promise<LocalBackup> {
    const emergencyMeta = this.store.db.readOnly ? this.store.db.emergencyTable<MetaRecord>('meta') : []
    const identityValue = emergencyMeta.find((record) => record.key === 'identity')?.value
    const identity = this.store.db.readOnly
      ? identityValue?.kind === 'identity' ? identityValue : null
      : await this.store.identity()
    const events = await this.store.getAllEvents()
    const outbox = this.store.db.readOnly ? this.store.db.emergencyTable<OutboxRecord>('outbox') : await this.store.listOutbox()
    const cursorRecord = this.store.db.readOnly ? emergencyMeta.find((record) => record.key === 'cursor') : await this.store.db.meta.get('cursor')
    const reconcileRecord = this.store.db.readOnly ? emergencyMeta.find((record) => record.key === 'reconcile') : await this.store.db.meta.get('reconcile')
    const releaseRecord = this.store.db.readOnly ? emergencyMeta.find((record) => record.key === 'release') : await this.store.db.meta.get('release')
    const cursor = cursorRecord?.value.kind === 'cursor' ? cursorRecord.value.cursor : null
    const reconcile: Extract<MetaRecord['value'], { kind: 'reconcile' }> = reconcileRecord?.value.kind === 'reconcile' ? reconcileRecord.value : { kind: 'reconcile', last_full_at: null, revision: 0, generation: 0 }
    return {
      format: 'cpa-learning-backup',
      format_version: 1,
      exported_at: this.now().toISOString(),
      user_id: this.store.ownerUserId,
      device_id: identity?.device_id ?? '00000000-0000-4000-8000-000000000000',
      release_manifest: releaseRecord?.value.kind === 'release' ? releaseRecord.value.manifest : null,
      events,
      diagnostics: {
        cursor,
        last_full_reconcile_at: reconcile.last_full_at,
        outbox_event_ids: outbox.map((row) => row.event_id),
        revision: reconcile.revision,
        generation: reconcile.generation,
      },
    }
  }

  async exportBackupJson(): Promise<string> {
    return JSON.stringify(await this.exportBackup())
  }

  async preflightImport(input: BackupInput): Promise<ImportPreflight> {
    const source = await readBackup(input)
    const parsed = BackupSchema.safeParse(source.decoded)
    if (!parsed.success) throw new BackupPreflightError(`Backup schema validation failed: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
    const backup = parsed.data
    if (backup.user_id !== this.store.ownerUserId) throw new BackupPreflightError('Backup belongs to another account')
    const local = await this.store.getAllEvents()
    const localById = new Map(local.map((event) => [event.event_id, event]))
    const fileById = new Map<string, StudyEvent>()
    const conflicts: string[] = []
    for (const event of backup.events) {
      if (event.user_id !== this.store.ownerUserId || !await verifyEventHash(event)) {
        throw new BackupPreflightError(`Backup event ${event.event_id} failed ownership or hash verification`)
      }
      const previous = fileById.get(event.event_id)
      if (previous && content(previous) !== content(event)) conflicts.push(event.event_id)
      else if (previous) continue
      else fileById.set(event.event_id, event)
      const existing = localById.get(event.event_id)
      if (existing && content(existing) !== content(event)) conflicts.push(event.event_id)
    }
    if (conflicts.length > 0) throw new BackupPreflightError(`Backup contains event ID content conflicts: ${[...new Set(conflicts)].join(', ')}`, [...new Set(conflicts)])
    const unique = [...fileById.values()]
    const fresh = unique.filter((event) => !localById.has(event.event_id))
    const times = unique.map((event) => event.client_at).sort()
    const finalProjection = await projectEvents([...local, ...fresh])
    if (finalProjection.invalidEventIds.length > 0 || finalProjection.conflictingEventIds.length > 0) {
      throw new BackupPreflightError('Complete imported event set cannot produce a valid projection')
    }
    return {
      fileHash: source.fileHash,
      byteLength: source.byteLength,
      eventCount: unique.length,
      newEventCount: fresh.length,
      duplicateCount: unique.length - fresh.length,
      from: times[0] ?? null,
      to: times.at(-1) ?? null,
      events: unique,
      finalProjection,
      finalEventCount: local.length + fresh.length,
    }
  }

  async importBackup(input: BackupInput): Promise<ImportResult> {
    this.store.db.assertWritable()
    const preflight = await this.preflightImport(input)
    await this.faults?.afterPreflight?.()
    let markerRunId: string | null = null
    try {
      const progress = await this.store.runImportExclusive(async (appendEvents) => {
        // The second complete local conflict check, marker creation and every
        // batch are one non-reentrant lock critical section. Normal appendEvents
        // cannot interleave, and the restricted closure never reacquires the lock.
        const active = await this.store.activeImport()
        if (active && active.file_hash !== preflight.fileHash) {
          throw new BackupPreflightError('An unfinished import requires selecting the same backup file (matching SHA-256)')
        }
        const resumed = active !== null
        const localAtStart = (await this.store.db.events.toArray()).map((record) => record.event)
        const existingIds = new Set(localAtStart.map((event) => event.event_id))
        const localById = new Map(localAtStart.map((event) => [event.event_id, event]))
        const concurrentConflicts = preflight.events.filter((event) => {
          const existing = localById.get(event.event_id)
          return existing !== undefined && content(existing) !== content(event)
        })
        if (concurrentConflicts.length > 0) throw new BackupPreflightError(`Local data changed during preflight with content conflicts: ${concurrentConflicts.map((event) => event.event_id).join(', ')}`)
        const fresh = preflight.events.filter((event) => !existingIds.has(event.event_id))
        const runId = active?.run_id ?? (fresh.length > 0 ? globalThis.crypto.randomUUID() : null)
        markerRunId = runId
        if (runId === null) {
          return { result: { fileHash: preflight.fileHash, imported: 0, duplicates: preflight.eventCount, batches: 0, resumed }, clearRunId: null }
        }

        const now = this.now().toISOString()
        await this.store.db.transaction('rw', this.store.db.import_runs, async () => {
          const current = await this.store.db.import_runs.get(runId)
          const run: ImportRunRecord = {
            owner_user_id: this.store.ownerUserId,
            run_id: runId,
            file_hash: preflight.fileHash,
            status: 'running',
            total_events: preflight.eventCount,
            imported_events: preflight.eventCount - fresh.length,
            completed_batches: current?.completed_batches ?? 0,
            started_at: current?.started_at ?? now,
            updated_at: now,
            completed_at: null,
            error: null,
          }
          await this.store.db.import_runs.put(run)
        })

        let completed = 0
        for (let offset = 0; offset < fresh.length; offset += this.batchSize) {
          const batch = fresh.slice(offset, offset + this.batchSize)
          completed += 1
          await appendEvents(batch, {
            source: 'import',
            enqueue: true,
            importProgress: { runId, importedEvents: preflight.eventCount - fresh.length + offset + batch.length, completedBatches: completed },
            precomputedProjection: preflight.finalProjection,
            finalEventCount: preflight.finalEventCount,
          })
          await this.faults?.afterBatch?.(completed)
        }
        if (fresh.length === 0) {
          await appendEvents([], {
            source: 'import',
            enqueue: true,
            importProgress: { runId, importedEvents: preflight.eventCount, completedBatches: 0 },
            precomputedProjection: preflight.finalProjection,
            finalEventCount: preflight.finalEventCount,
          })
        }
        return {
          result: { fileHash: preflight.fileHash, imported: fresh.length, duplicates: preflight.eventCount - fresh.length, batches: completed, resumed },
          clearRunId: runId,
        }
      })
      if (progress.clearRunId) await this.store.finalizeImport(progress.clearRunId)
      return progress.result
    } catch (error) {
      if (markerRunId) {
        // If logout won the lock first, leave the run as running. Startup will
        // rebuild from actually committed events and mark it interrupted then.
        await this.store.markImportInterrupted(markerRunId, error).catch(() => undefined)
      }
      throw error
    }
  }

  async clearLocalData(options: { confirmed: boolean; synchronizedOrExported: boolean }): Promise<void> {
    this.store.db.assertWritable()
    // Destructive cleanup remains available after logout only through this
    // explicitly confirmed path; ordinary Outbox reads stay locked.
    const outbox = await this.store.db.outbox.where('owner_user_id').equals(this.store.ownerUserId).toArray()
    if (outbox.length > 0 && !options.synchronizedOrExported) {
      throw new Error(`${outbox.length} events are not synchronized. Synchronize or export a backup before clearing local data.`)
    }
    if (!options.confirmed) throw new Error('Clearing local data requires a second explicit confirmation')
    await this.store.db.close()
    await this.store.db.delete()
  }

  async logout(): Promise<void> {
    await this.store.lockAccount()
  }
}

export { MAX_IMPORT_BYTES }

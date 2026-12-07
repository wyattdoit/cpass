import { z } from 'zod'

import { ContentHashSchema, UuidSchema } from '@/domain/primitives.ts'
import { StudyEventSchema } from '@/domain/events.ts'
import type { Projection } from '@/domain/projection.ts'

export const LOCAL_DATABASE_VERSION = 2
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024

export const SyncCursorSchema = z.object({
  server_at: z.string(),
  event_id: UuidSchema,
  generation: z.number().int().nonnegative(),
}).strict()
export type SyncCursor = z.infer<typeof SyncCursorSchema>

export const OutboxRecordSchema = z.object({
  owner_user_id: UuidSchema,
  event_id: UuidSchema,
  aggregate_id: z.string().min(1),
  event_type: z.enum(['attempt.submitted', 'attempt.self_graded', 'session.checkpointed', 'session.finalized', 'favorite.changed', 'plan.changed', 'case.progress_saved', 'practice_preferences.changed']),
  status: z.enum(['pending', 'in_flight']),
  lease_token: UuidSchema.nullable(),
  leased_at: z.string().nullable(),
  attempts: z.number().int().nonnegative(),
  active: z.boolean(),
  priority: z.enum(['urgent', 'normal', 'active_checkpoint', 'checkpoint']),
  created_at: z.string(),
  updated_at: z.string(),
}).strict()
export type StudyEventType = z.infer<typeof StudyEventSchema>['event_type']
export type OutboxRecord = z.infer<typeof OutboxRecordSchema>

export const MetaValueSchema = z.union([
  z.object({ kind: z.literal('write_lock'), token: UuidSchema, acquired_at: z.string() }).strict(),
  z.object({ kind: z.literal('identity'), owner_user_id: UuidSchema, device_id: UuidSchema, locked: z.boolean(), last_verified_at: z.string().nullable() }).strict(),
  z.object({ kind: z.literal('cursor'), cursor: SyncCursorSchema.nullable(), updated_at: z.string() }).strict(),
  z.object({ kind: z.literal('reconcile'), last_full_at: z.string().nullable(), revision: z.number().int().nonnegative(), generation: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal('reconcile_scan'), scan_id: UuidSchema, cursor: SyncCursorSchema.nullable(), started_generation: z.number().int().nonnegative(), completed_generation: z.number().int().nonnegative().nullable(), in_progress: z.boolean(), page_count: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal('reconcile_seen_page'), scan_id: UuidSchema, page: z.number().int().nonnegative(), event_ids: z.array(UuidSchema) }).strict(),
  z.object({ kind: z.literal('sync_attention'), reason: z.literal('missing_receipts'), event_ids: z.array(UuidSchema), updated_at: z.string() }).strict(),
  z.object({ kind: z.literal('release'), manifest: z.unknown(), updated_at: z.string() }).strict(),
  z.object({ kind: z.literal('migration'), status: z.enum(['ready', 'read_only']), version: z.number().int().positive(), error: z.string().nullable() }).strict(),
])
export type MetaValue = z.infer<typeof MetaValueSchema>

export interface EventRecord {
  owner_user_id: string
  event_id: string
  event_type: StudyEventType
  aggregate_id: string
  event_hash: string
  client_at: string
  event: z.infer<typeof StudyEventSchema>
}

export interface ProjectionRecord {
  owner_user_id: string
  projection_id: 'current'
  revision: number
  generation: number
  event_count: number
  value: Projection | null
}

export interface MetaRecord {
  owner_user_id: string
  key: 'identity' | 'cursor' | 'reconcile' | 'reconcile_scan' | 'sync_attention' | `reconcile_seen:${string}` | 'release' | 'migration' | 'write_lock'
  value: MetaValue
}

export interface ReceiptRecord {
  owner_user_id: string
  event_id: string
  event_hash: string
  synced_at: string
  server_at: string | null
}

export interface QuarantineRecord {
  owner_user_id: string
  event_id: string
  source: 'local' | 'sync' | 'import' | 'migration'
  reason: 'owner_mismatch' | 'schema_invalid' | 'hash_invalid' | 'content_conflict' | 'transaction_conflict'
  event_hash: string | null
  existing_event_hash: string | null
  event: unknown
  quarantined_at: string
}

export interface ImportRunRecord {
  owner_user_id: string
  run_id: string
  file_hash: string
  status: 'running' | 'interrupted' | 'completed'
  total_events: number
  imported_events: number
  completed_batches: number
  started_at: string
  updated_at: string
  completed_at: string | null
  error: string | null
}

export interface LocalBackup {
  format: 'cpa-learning-backup'
  format_version: 1
  exported_at: string
  user_id: string
  device_id: string
  release_manifest: unknown
  events: z.infer<typeof StudyEventSchema>[]
  diagnostics: {
    cursor: SyncCursor | null
    last_full_reconcile_at: string | null
    outbox_event_ids: string[]
    revision: number
    generation: number
  }
}

export const BackupSchema = z.object({
  format: z.literal('cpa-learning-backup'),
  format_version: z.literal(1),
  exported_at: z.string(),
  user_id: UuidSchema,
  device_id: UuidSchema,
  release_manifest: z.unknown(),
  events: z.array(StudyEventSchema),
  diagnostics: z.object({
    cursor: SyncCursorSchema.nullable(),
    last_full_reconcile_at: z.string().nullable(),
    outbox_event_ids: z.array(UuidSchema),
    revision: z.number().int().nonnegative(),
    generation: z.number().int().nonnegative(),
  }).strict(),
}).strict()

export const BackupFileHashSchema = ContentHashSchema

import { canonicalJson } from '@/domain/canonical.ts'
import type { StudyEvent } from '@/domain/events.ts'
import { eventInsertRow } from '@/data/supabase/event-api.ts'

export const MAX_UPLOAD_EVENTS = 100
export const MAX_UPLOAD_UTF8_BYTES = 8 * 1024 * 1024

export function requestUtf8Bytes(events: readonly StudyEvent[]): number {
  return new TextEncoder().encode(canonicalJson(events.map(eventInsertRow))).length
}

export function uploadBatch(events: readonly StudyEvent[]): StudyEvent[] {
  const batch: StudyEvent[] = []
  for (const event of events.slice(0, MAX_UPLOAD_EVENTS)) {
    if (requestUtf8Bytes([event]) > MAX_UPLOAD_UTF8_BYTES) {
      throw new Error(`Event ${event.event_id} exceeds the 8 MiB canonical request limit`)
    }
    if (requestUtf8Bytes([...batch, event]) > MAX_UPLOAD_UTF8_BYTES) break
    batch.push(event)
  }
  return batch
}

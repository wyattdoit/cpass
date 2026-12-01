import 'fake-indexeddb/auto'

import { afterEach } from 'vitest'

import type { SessionCheckpointedEvent } from '@/domain/events.ts'
import { checkpoint, ids, withValidHash } from '../domain/fixtures.ts'
import { LocalEventStore } from '@/data/local/event-store.ts'
import type { LocalEventStoreOptions } from '@/data/local/event-store.ts'

let sequence = 0
const openStores: LocalEventStore[] = []

export async function openStore(options: LocalEventStoreOptions = {}, userId: string = ids.user): Promise<LocalEventStore> {
  const store = await LocalEventStore.open(userId, {
    deviceId: ids.device,
    databaseName: `test-local-${sequence += 1}`,
    ...options,
  })
  openStores.push(store)
  return store
}

export async function hashedCheckpoint(eventId: string, clientAt: string, sessionId: string = ids.session): Promise<SessionCheckpointedEvent> {
  return withValidHash(checkpoint({ event_id: eventId, client_at: clientAt, aggregate_id: sessionId, payload: { checkpoint_client_at: clientAt } }))
}

afterEach(async () => {
  await Promise.all(openStores.splice(0).map(async (store) => { await store.close() }))
})

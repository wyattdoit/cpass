const GUEST_DATABASE_NAME = 'cpa-learning-guest'

export async function openGuestStore() {
  const { LocalEventStore } = await import('./event-store.ts')
  return LocalEventStore.open('4e55c12b-56af-4be2-97d5-2a5c376eb4fa', {
    databaseName: GUEST_DATABASE_NAME,
    localOnly: true,
  })
}

export async function getGuestResumeId() {
  const indexedDb = globalThis.indexedDB
  if (!indexedDb) return undefined
  if (typeof indexedDb.databases === 'function') {
    const databases = await indexedDb.databases().catch(() => null)
    if (databases && !databases.some(({ name }) => name === GUEST_DATABASE_NAME)) return undefined
  }
  const store = await openGuestStore()
  try {
    const projection = await store.getProjection()
    let latestId: string | undefined
    let latestTimestamp = ''
    for (const session of Object.values(projection?.sessions ?? {})) {
      if (session.status !== 'active' || !session.checkpoint) continue
      const timestamp = session.checkpoint.checkpoint_client_at
      if (timestamp <= latestTimestamp) continue
      latestTimestamp = timestamp
      latestId = session.session_id
    }
    return latestId
  } finally {
    await store.close()
  }
}

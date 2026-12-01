export interface LockHandle {
  readonly token: string
}

export interface LockAdapter {
  request<T>(name: string, callback: (handle: LockHandle) => Promise<T>): Promise<T>
}

interface SharedLockRecord {
  id?: number
  name: string
  token: string
  expires_at: number
}

export interface IndexedDBLockOptions {
  databaseName?: string
  leaseMs?: number
  heartbeatMs?: number
  shouldHeartbeat?: () => boolean
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Lock request failed'))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Lock transaction aborted'))
    transaction.onerror = () => reject(transaction.error ?? new Error('Lock transaction failed'))
  })
}

class SharedIndexedDBLockAdapter implements LockAdapter {
  private databasePromise: Promise<IDBDatabase> | null = null
  private readonly databaseName: string
  private readonly leaseMs: number
  private readonly heartbeatMs: number
  private readonly shouldHeartbeat: () => boolean

  constructor(options: IndexedDBLockOptions = {}) {
    this.databaseName = options.databaseName ?? 'cpa-learning-shared-locks'
    this.leaseMs = Math.max(100, options.leaseMs ?? 10_000)
    this.heartbeatMs = Math.max(20, options.heartbeatMs ?? Math.floor(this.leaseMs / 3))
    this.shouldHeartbeat = options.shouldHeartbeat ?? (() => true)
  }

  private database(): Promise<IDBDatabase> {
    this.databasePromise ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(this.databaseName, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('locks', { keyPath: 'id', autoIncrement: true })
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close()
        resolve(request.result)
      }
      request.onerror = () => reject(request.error ?? new Error('Cannot open shared lock database'))
    })
    return this.databasePromise
  }

  private async enqueue(name: string, token: string): Promise<number> {
    const database = await this.database()
    const transaction = database.transaction('locks', 'readwrite')
    const done = transactionDone(transaction)
    const id = await requestResult(transaction.objectStore('locks').add({ name, token, expires_at: Date.now() + this.leaseMs } satisfies SharedLockRecord))
    await done
    return id as number
  }

  private async tryAcquire(id: number, name: string, token: string): Promise<boolean> {
    const database = await this.database()
    const transaction = database.transaction('locks', 'readwrite')
    const done = transactionDone(transaction)
    const table = transaction.objectStore('locks')
    const rows = await requestResult(table.getAll()) as SharedLockRecord[]
    const now = Date.now()
    const live = rows.filter((row) => row.name === name && row.expires_at > now).sort((left, right) => (left.id ?? 0) - (right.id ?? 0))
    for (const row of rows) if (row.expires_at <= now) table.delete(row.id as number)
    const first = live[0]
    if (!first || first.id !== id || first.token !== token) {
      await done
      return false
    }
    table.put({ ...first, expires_at: now + this.leaseMs })
    await done
    return true
  }

  private async heartbeat(id: number, token: string): Promise<void> {
    if (!this.shouldHeartbeat()) return
    const database = await this.database()
    const transaction = database.transaction('locks', 'readwrite')
    const done = transactionDone(transaction)
    const table = transaction.objectStore('locks')
    const current = await requestResult(table.get(id)) as SharedLockRecord | undefined
    if (current?.token === token) table.put({ ...current, expires_at: Date.now() + this.leaseMs })
    await done
  }

  private async release(id: number, token: string): Promise<void> {
    const database = await this.database()
    const transaction = database.transaction('locks', 'readwrite')
    const done = transactionDone(transaction)
    const table = transaction.objectStore('locks')
    const current = await requestResult(table.get(id)) as SharedLockRecord | undefined
    if (current?.token === token) table.delete(id)
    await done
  }

  async request<T>(name: string, callback: (handle: LockHandle) => Promise<T>): Promise<T> {
    const token = globalThis.crypto.randomUUID()
    const id = await this.enqueue(name, token)
    const heartbeat = setInterval(() => { void this.heartbeat(id, token).catch(() => undefined) }, this.heartbeatMs)
    try {
      while (!await this.tryAcquire(id, name, token)) {
        await new Promise((resolve) => setTimeout(resolve, 10 + Math.floor(Math.random() * 10)))
      }
      return await callback({ token })
    } finally {
      clearInterval(heartbeat)
      await this.release(id, token)
    }
  }

  close(): void {
    void this.databasePromise?.then((database) => database.close())
    this.databasePromise = null
  }
}

export function createIndexedDBLockAdapter(options: IndexedDBLockOptions = {}): LockAdapter & { close(): void } {
  return new SharedIndexedDBLockAdapter(options)
}

function navigatorLocks(): LockAdapter | null {
  const locks = globalThis.navigator?.locks
  if (!locks) return null
  return {
    request: async <T>(name: string, callback: (handle: LockHandle) => Promise<T>): Promise<T> => await locks.request(name, async () => await callback({ token: globalThis.crypto.randomUUID() })),
  }
}

export function preferredLockAdapter(): LockAdapter {
  return navigatorLocks() ?? createIndexedDBLockAdapter()
}

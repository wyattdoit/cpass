export type SyncFailureKind = 'auth' | 'permanent' | 'transient' | 'offline'

export class SyncFailure extends Error {
  constructor(message: string, readonly kind: SyncFailureKind, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SyncFailure'
  }
}

export function retryDelayMs(consecutiveFailures: number, random = Math.random()): number {
  if (consecutiveFailures >= 8) return 300_000
  const base = Math.min(60_000, 1000 * 2 ** Math.max(0, consecutiveFailures - 1))
  if (base >= 60_000) return 60_000
  const jittered = Math.round(base * (0.9 + Math.max(0, Math.min(1, random)) * 0.3))
  return Math.max(1000, Math.min(60_000, jittered))
}

export function classifySyncError(error: unknown): SyncFailure {
  if (error instanceof SyncFailure) return error
  if (error instanceof DOMException && error.name === 'AbortError') return new SyncFailure('Synchronization was cancelled', 'offline', { cause: error })
  const value = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {}
  const status = typeof value['status'] === 'number' ? value['status'] : typeof value['statusCode'] === 'number' ? Number(value['statusCode']) : null
  const code = typeof value['code'] === 'string' ? value['code'] : ''
  const message = error instanceof Error ? error.message : String(error)
  if (status === 401 || code === 'PGRST301') return new SyncFailure('登录已失效，请重新登录', 'auth', { cause: error })
  if (status === 403 || status === 400 || status === 404 || status === 409 || status === 413 || status === 422 || /^(22|23|42|42501)/.test(code) || /schema|permission|denied|quota|invalid hash|owner|generation|locked/i.test(message)) {
    return new SyncFailure(message, 'permanent', { cause: error })
  }
  if (status === 429 || (status !== null && status >= 500) || /network|offline|fetch|response lost|timeout|abort/i.test(message) || code === 'network') {
    const offline = typeof navigator !== 'undefined' && !navigator.onLine
    return new SyncFailure(offline ? '离线，事件待同步' : message, offline ? 'offline' : 'transient', { cause: error })
  }
  return new SyncFailure(message, 'permanent', { cause: error })
}

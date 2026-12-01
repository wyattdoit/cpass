export interface HashableEvent {
  user_id: string
  event_id: string
  event_type: string
  aggregate_id: string
  payload: unknown
  schema_version: number
  device_id: string
  client_at: string
}

const utcMilliseconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function normalize(value: unknown, seen: Set<object>): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Canonical JSON rejects non-finite numbers')
    return Object.is(value, -0) ? 0 : value
  }
  if (typeof value !== 'object') throw new TypeError(`Canonical JSON rejects ${typeof value}`)
  if (seen.has(value)) throw new TypeError('Canonical JSON rejects cycles')
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return Array.from({ length: value.length }, (_, index) => {
        const item = value[index]
        if (!Object.hasOwn(value, index) || item === undefined) throw new TypeError('Canonical JSON rejects sparse arrays and undefined array items')
        return normalize(item, seen)
      })
    }
    const prototype: unknown = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError('Canonical JSON only accepts plain objects')
    if (Object.getOwnPropertySymbols(value).length > 0) throw new TypeError('Canonical JSON rejects symbol keys')
    const output = Object.create(null) as Record<string, unknown>
    for (const key of Object.keys(value).sort(compareCodeUnits)) {
      const item = (value as Record<string, unknown>)[key]
      if (item === undefined) throw new TypeError('Canonical JSON rejects undefined object properties')
      output[key] = normalize(item, seen)
    }
    return output
  } finally {
    seen.delete(value)
  }
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value, new Set()))
}

export const canonicalize = canonicalJson

function requireClientAt(value: string): void {
  const parsed = Date.parse(value)
  if (!utcMilliseconds.test(value) || Number.isNaN(parsed) || new Date(parsed).toISOString() !== value) {
    throw new TypeError('client_at must be a valid UTC timestamp with exactly milliseconds')
  }
}

export function hashableEvent(event: HashableEvent): HashableEvent {
  requireClientAt(event.client_at)
  return {
    user_id: event.user_id,
    event_id: event.event_id,
    event_type: event.event_type,
    aggregate_id: event.aggregate_id,
    payload: event.payload,
    schema_version: event.schema_version,
    device_id: event.device_id,
    client_at: event.client_at,
  }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const copy = new Uint8Array(bytes)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy)
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  }
  const nodeCrypto = 'node:crypto'
  const { createHash } = await import(/* @vite-ignore */ nodeCrypto) as typeof import('node:crypto')
  return createHash('sha256').update(bytes).digest('hex')
}

export async function eventHash(event: HashableEvent): Promise<string> {
  return sha256(new TextEncoder().encode(canonicalJson(hashableEvent(event))))
}

export const createEventHash = eventHash

export async function verifyEventHash(event: HashableEvent & { event_hash: string; server_at?: string | undefined }): Promise<boolean> {
  return (await eventHash(event)) === event.event_hash
}

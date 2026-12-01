import { canonicalJson, eventHash, verifyEventHash } from '@/domain/canonical'
import { submitted } from './fixtures'

describe('canonical JSON and hashing', () => {
  it('sorts object keys recursively by code units but preserves arrays', () => {
    expect(canonicalJson({ z: 1, a: [{ b: 2, a: 1 }, 3] })).toBe('{"a":[{"a":1,"b":2},3],"z":1}')
  })
  it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY, new Date(), 1n, () => 1])('rejects non-JSON value %s', (value) => {
    expect(() => canonicalJson(value)).toThrow()
  })
  it('rejects sparse arrays and cycles', () => {
    expect(() => canonicalJson(Array(1))).toThrow()
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    expect(() => canonicalJson(cycle)).toThrow()
  })
  it('requires UTC millisecond timestamps', async () => {
    await expect(eventHash({ ...submitted(), client_at: '2026-12-01T00:00:00Z' })).rejects.toThrow()
  })
  it('matches a golden vector', async () => {
    expect(await eventHash(submitted())).toBe('5010c8be13888241a5302c2475af49e4d2d1aadcdcf7017e163dfe9833e293b2')
  })
  it('detects tampering even when the supplied hash is retained', async () => {
    const event = { ...submitted(), event_hash: await eventHash(submitted()) }
    expect(await verifyEventHash(event)).toBe(true)
    expect(await verifyEventHash({ ...event, payload: { ...event.payload, score: 0 } })).toBe(false)
    expect(await verifyEventHash({ ...event, server_at: '2026-12-02T00:00:00.000Z' })).toBe(true)
  })
})

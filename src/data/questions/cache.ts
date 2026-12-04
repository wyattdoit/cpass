export const QUESTION_CACHE = 'cpa-question-releases-v1'
export const BROWSED_MANIFEST_CACHE = 'cpa-question-manifest-v1'

export function absoluteUrl(value: string): string {
  return new URL(value, globalThis.location?.href ?? 'http://localhost/').href
}

export async function cachedResponse(url: string, cacheName?: string): Promise<Response | undefined> {
  return globalThis.caches?.match(absoluteUrl(url), cacheName ? { cacheName } : undefined).catch(() => undefined)
}

import type { Bank, Manifest } from '@/domain/content.ts'

import { manifestUrl } from './release.ts'
import { QuestionRepository, releaseBankUrl } from './repository.ts'

export const QUESTION_CACHE = 'cpa-question-releases-v1'

export interface DownloadProgress {
  phase: 'validating' | 'saving' | 'complete'
  release: string
}

function absoluteUrl(value: string): string {
  return new URL(value, globalThis.location?.href ?? 'http://localhost/').href
}

function jsonResponse(value: Manifest | Bank): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

export class QuestionDownloads {
  constructor(readonly repository: QuestionRepository = new QuestionRepository()) {}

  async download(manifest: Manifest, onProgress?: (progress: DownloadProgress) => void): Promise<void> {
    onProgress?.({ phase: 'validating', release: manifest.release })
    const bank = await this.repository.loadBank(manifest)
    onProgress?.({ phase: 'saving', release: manifest.release })
    const cache = await globalThis.caches.open(QUESTION_CACHE)
    const bankRequest = absoluteUrl(releaseBankUrl(manifest.release, manifest.files.bank, this.repository.baseUrl))
    const manifestRequest = absoluteUrl(manifestUrl(this.repository.baseUrl))
    const archivedManifestRequest = absoluteUrl(`${this.repository.baseUrl}/releases/${manifest.release}/manifest.json`)
    await cache.put(bankRequest, jsonResponse(bank))
    await cache.put(manifestRequest, jsonResponse(manifest))
    await cache.put(archivedManifestRequest, jsonResponse(manifest))
    onProgress?.({ phase: 'complete', release: manifest.release })
  }

  async isDownloaded(release: string): Promise<boolean> {
    if (typeof globalThis.caches === 'undefined') return false
    const cache = await globalThis.caches.open(QUESTION_CACHE)
    const url = absoluteUrl(releaseBankUrl(release, 'bank.json', this.repository.baseUrl))
    return Boolean(await cache.match(url))
  }

  async clearUnused(usedReleases: readonly string[]): Promise<number> {
    if (typeof globalThis.caches === 'undefined') return 0
    const used = new Set(usedReleases)
    const cache = await globalThis.caches.open(QUESTION_CACHE)
    const requests = await cache.keys()
    let removed = 0
    for (const request of requests) {
      const release = request.url.match(/\/releases\/([a-f0-9]{64})\//)?.[1]
      if (release && used.has(release)) continue
      if (await cache.delete(request)) removed += 1
    }
    return removed
  }

  async clear(): Promise<boolean> {
    if (typeof globalThis.caches === 'undefined') return false
    return globalThis.caches.delete(QUESTION_CACHE)
  }
}

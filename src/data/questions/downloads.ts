import type { Bank, Manifest } from '@/domain/content.ts'
import { preferredLockAdapter } from '@/data/local/lock.ts'

import { absoluteUrl, cachedResponse, QUESTION_CACHE } from './cache.ts'
import { archivedManifestUrl, manifestUrl } from './release.ts'
import { QuestionRepository, releaseBankUrl } from './repository.ts'

export { QUESTION_CACHE } from './cache.ts'

const downloadLock = preferredLockAdapter()

export interface DownloadProgress {
  phase: 'validating' | 'saving' | 'complete'
  release: string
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
    if (!globalThis.caches) throw new Error('当前浏览器无法保存离线题库')
    onProgress?.({ phase: 'validating', release: manifest.release })
    const bank = await this.repository.loadBank(manifest)
    onProgress?.({ phase: 'saving', release: manifest.release })
    const bankRequest = absoluteUrl(releaseBankUrl(manifest.release, manifest.files.bank, this.repository.baseUrl))
    const manifestRequest = absoluteUrl(manifestUrl(this.repository.baseUrl))
    const archivedManifestRequest = absoluteUrl(archivedManifestUrl(manifest.release, this.repository.baseUrl))
    await downloadLock.request(QUESTION_CACHE, async () => {
      const cache = await globalThis.caches.open(QUESTION_CACHE)
      await cache.put(bankRequest, jsonResponse(bank))
      await cache.put(archivedManifestRequest, jsonResponse(manifest))
      await cache.put(manifestRequest, jsonResponse(manifest))
    })
    onProgress?.({ phase: 'complete', release: manifest.release })
  }

  async isDownloaded(release: string, fileName = 'bank.json'): Promise<boolean> {
    const baseUrl = this.repository.baseUrl
    const [bank, manifest] = await Promise.all([
      cachedResponse(releaseBankUrl(release, fileName, baseUrl), QUESTION_CACHE),
      cachedResponse(archivedManifestUrl(release, baseUrl), QUESTION_CACHE),
    ])
    return Boolean(bank && manifest)
  }

  async clearUnused(usedReleases: readonly string[]): Promise<number> {
    if (typeof globalThis.caches === 'undefined') return 0
    return downloadLock.request(QUESTION_CACHE, async () => {
      const releasesUrl = absoluteUrl(`${this.repository.baseUrl}/releases/`)
      const used = new Set(usedReleases)
      const cache = await globalThis.caches.open(QUESTION_CACHE)
      const current = await this.repository.getDownloadedManifest()
      if (current) used.add(current.release)
      let removed = 0
      for (const request of await cache.keys()) {
        if (!request.url.startsWith(releasesUrl)) continue
        const release = request.url.slice(releasesUrl.length).split('/', 1)[0]
        if (release && !used.has(release) && await cache.delete(request)) removed += 1
      }
      return removed
    })
  }

  async clear(): Promise<boolean> {
    if (typeof globalThis.caches === 'undefined') return false
    return downloadLock.request(QUESTION_CACHE, () => globalThis.caches.delete(QUESTION_CACHE))
  }
}

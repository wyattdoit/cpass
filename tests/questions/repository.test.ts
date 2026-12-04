import 'fake-indexeddb/auto'

import { QuestionDownloads, QUESTION_CACHE } from '@/data/questions/downloads.ts'
import { QuestionRepository, releaseBankUrl, verifyBankRelease } from '@/data/questions/repository.ts'
import { archivedManifestUrl, parseBank, parseManifest } from '@/data/questions/release.ts'
import { contentBank, contentManifest } from '../learning/content-fixtures.ts'

const manifest = parseManifest(contentManifest)
const bank = parseBank(contentBank)

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function successfulFetch(): typeof globalThis.fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/content/manifest.json')) return json(manifest)
    if (url.includes(`/releases/${manifest.release}/bank.json`)) return json(bank)
    return new Response('not found', { status: 404 })
  }) as unknown as typeof globalThis.fetch
}

function requestKey(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input)
}

class MemoryCache {
  readonly records = new Map<string, Response>()

  async put(input: RequestInfo | URL, response: Response): Promise<void> {
    this.records.set(requestKey(input), response.clone())
  }

  async match(input: RequestInfo | URL): Promise<Response | undefined> {
    return this.records.get(requestKey(input))?.clone()
  }

  async keys(): Promise<Request[]> {
    return [...this.records.keys()].map((url) => new Request(url))
  }

  async delete(input: RequestInfo | URL): Promise<boolean> {
    return this.records.delete(requestKey(input))
  }
}

function cacheStorage() {
  const stores = new Map<string, MemoryCache>()
  return {
    stores,
    async open(name: string): Promise<MemoryCache> {
      let cache = stores.get(name)
      if (!cache) {
        cache = new MemoryCache()
        stores.set(name, cache)
      }
      return cache
    },
    async match(input: RequestInfo | URL, options?: MultiCacheQueryOptions): Promise<Response | undefined> {
      if (options?.cacheName) return stores.get(options.cacheName)?.match(input)
      for (const cache of stores.values()) {
        const match = await cache.match(input)
        if (match) return match
      }
      return undefined
    },
    async delete(name: string): Promise<boolean> {
      return stores.delete(name)
    },
  }
}

const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches')

afterEach(() => {
  if (originalCaches) Object.defineProperty(globalThis, 'caches', originalCaches)
  else Reflect.deleteProperty(globalThis, 'caches')
})

describe('题库运行时仓库', () => {
  it('按真实发布文件校验 manifest、bank Schema 和 release SHA-256', async () => {
    const repository = new QuestionRepository({ fetcher: successfulFetch() })
    const loaded = await repository.loadCurrent()

    expect(loaded.manifest.release).toBe(manifest.release)
    expect(loaded.bank.questions).toHaveLength(18)
    await expect(verifyBankRelease(loaded.bank, manifest.release)).resolves.toBeUndefined()
  })

  it('拒绝内容被篡改但 Schema 仍合法的 bank', async () => {
    const tampered = structuredClone(bank)
    const first = tampered.questions[0]
    if (!first) throw new Error('missing fixture')
    first.question.stem = `${first.question.stem}（篡改）`
    const repository = new QuestionRepository({
      fetcher: vi.fn(async () => json(tampered)) as unknown as typeof globalThis.fetch,
    })

    await expect(repository.loadRelease(manifest.release)).rejects.toThrow('哈希校验失败')
  })

  it('清理后断网读取显式下载的题库优先于普通浏览缓存', async () => {
    const storage = cacheStorage()
    Object.defineProperty(globalThis, 'caches', { value: storage, configurable: true })
    await (await storage.open('cpa-question-manifest-v1')).put(
      new URL('./content/manifest.json', location.href).href,
      json({ ...manifest, release: 'f'.repeat(64) }),
    )
    const repository = new QuestionRepository({ fetcher: successfulFetch() })
    const downloads = new QuestionDownloads(repository)

    const archive = await storage.open(QUESTION_CACHE)
    const activeRelease = 'a'.repeat(64)
    const unusedRelease = 'b'.repeat(64)
    for (const release of [activeRelease, unusedRelease]) {
      await archive.put(new URL(archivedManifestUrl(release), location.href).href, json({ ...manifest, release }))
      await archive.put(new URL(releaseBankUrl(release), location.href).href, json({ ...bank, release }))
    }

    await downloads.download(manifest)
    expect(await downloads.isDownloaded(manifest.release)).toBe(true)
    expect(await downloads.clearUnused([activeRelease])).toBe(2)
    expect(await downloads.isDownloaded(activeRelease)).toBe(true)
    expect(await downloads.isDownloaded(unusedRelease)).toBe(false)
    const offline = new QuestionRepository({ fetcher: vi.fn(async () => { throw new Error('offline') }) as typeof globalThis.fetch })
    await expect(offline.loadCurrent()).resolves.toMatchObject({ manifest: { release: manifest.release }, bank: { release: manifest.release } })
    await expect(offline.loadHistorical(manifest.release)).resolves.toMatchObject({ bank: { release: manifest.release } })

    // Simulate a download made before cache cleanup preserved the current manifest.
    await archive.delete(new URL('./content/manifest.json', location.href).href)
    expect(await downloads.clearUnused([activeRelease])).toBe(0)
    await expect(offline.getManifest(true)).resolves.toMatchObject({ release: manifest.release })
  })
})

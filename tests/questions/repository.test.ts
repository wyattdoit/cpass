import { QuestionDownloads, QUESTION_CACHE } from '@/data/questions/downloads.ts'
import { QuestionRepository, verifyBankRelease } from '@/data/questions/repository.ts'
import { parseBank, parseManifest } from '@/data/questions/release.ts'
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
    async match(input: RequestInfo | URL): Promise<Response | undefined> {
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

  it('显式下载后可断网读取，清理时保留活跃 release', async () => {
    const storage = cacheStorage()
    Object.defineProperty(globalThis, 'caches', { value: storage, configurable: true })
    const repository = new QuestionRepository({ fetcher: successfulFetch() })
    const downloads = new QuestionDownloads(repository)
    await downloads.download(manifest)

    expect(await downloads.isDownloaded(manifest.release)).toBe(true)
    const offline = new QuestionRepository({ fetcher: vi.fn(async () => { throw new Error('offline') }) as typeof globalThis.fetch })
    await expect(offline.loadRelease(manifest.release)).resolves.toMatchObject({ release: manifest.release })
    await expect(offline.getManifest(true)).resolves.toMatchObject({ release: manifest.release })

    expect(await downloads.clearUnused([manifest.release])).toBe(1)
    expect(await downloads.isDownloaded(manifest.release)).toBe(true)
    expect(storage.stores.get(QUESTION_CACHE)?.records.size).toBe(2)
  })
})

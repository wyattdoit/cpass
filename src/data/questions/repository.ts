import { canonicalJson } from '@/domain/canonical.ts'
import { ContentHashSchema, isSafeBankFileName } from '@/domain/content.ts'
import type { Bank, Manifest } from '@/domain/content.ts'

import { absoluteUrl, BROWSED_MANIFEST_CACHE, cachedResponse, QUESTION_CACHE } from './cache.ts'
import { archivedManifestUrl, bankUrl, manifestUrl, parseBank, parseManifest, validateManifest } from './release.ts'

export interface QuestionRepositoryOptions {
  baseUrl?: string
  fetcher?: typeof globalThis.fetch
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

async function responseJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(`题库请求失败（HTTP ${response.status}）`)
  return response.json() as Promise<unknown>
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function bankCore(bank: Bank): unknown {
  return {
    schema_version: bank.schema_version,
    subjects: bank.subjects,
    chapters: bank.chapters,
    questions: bank.questions,
    exams: bank.exams,
  }
}

export async function verifyBankRelease(bank: Bank, expectedRelease: string): Promise<void> {
  const actual = await sha256(canonicalJson(bankCore(bank)))
  if (bank.release !== expectedRelease || actual !== expectedRelease) {
    throw new Error('题库 release 哈希校验失败，已拒绝加载')
  }
}

export function releaseBankUrl(release: string, fileName = 'bank.json', baseUrl = './content'): string {
  ContentHashSchema.parse(release)
  if (!isSafeBankFileName(fileName)) throw new Error('非法 bank 文件名')
  return `${trimTrailingSlash(baseUrl)}/releases/${release}/${fileName}`
}

export class QuestionRepository {
  readonly baseUrl: string
  private readonly fetcher: typeof globalThis.fetch
  private manifestPromise: Promise<Manifest> | null = null
  private readonly banks = new Map<string, Promise<Bank>>()

  constructor(options: QuestionRepositoryOptions = {}) {
    this.baseUrl = trimTrailingSlash(options.baseUrl ?? './content')
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
  }

  async getManifest(refresh = false): Promise<Manifest> {
    if (refresh) this.manifestPromise = null
    this.manifestPromise ??= this.fetchManifest()
    try {
      return await this.manifestPromise
    } catch (error) {
      this.manifestPromise = null
      throw error
    }
  }

  private async fetchManifest(): Promise<Manifest> {
    const url = manifestUrl(this.baseUrl)
    if (globalThis.navigator?.onLine === false) {
      const downloaded = await this.getDownloadedManifest()
      if (downloaded) return downloaded
    }
    try {
      const response = await this.fetcher(url, { cache: 'no-cache' })
      const manifest = parseManifest(await responseJson(response.clone()))
      try {
        const cache = await globalThis.caches?.open(BROWSED_MANIFEST_CACHE)
        await cache?.put(absoluteUrl(url), response)
      } catch {
        // Reading a live manifest still works when the browser blocks caching.
      }
      return manifest
    } catch (networkError) {
      const downloaded = await this.getDownloadedManifest()
      if (downloaded) return downloaded
      const cached = await cachedResponse(url, BROWSED_MANIFEST_CACHE)
      if (!cached) throw networkError
      return parseManifest(await responseJson(cached))
    }
  }

  async getDownloadedManifest(): Promise<Manifest | undefined> {
    const cache = await globalThis.caches?.open(QUESTION_CACHE).catch(() => undefined)
    if (!cache) return undefined
    const currentUrl = absoluteUrl(manifestUrl(this.baseUrl))
    const releasesUrl = absoluteUrl(`${this.baseUrl}/releases/`)
    // Older versions could remove the current manifest while retaining the downloaded archive.
    const archives = (await cache.keys()).toReversed().map(({ url }) => url)
      .filter((url) => url.startsWith(releasesUrl) && url.endsWith('/manifest.json'))
    for (const url of [currentUrl, ...archives]) {
      const response = await cache.match(url)
      const manifest = validateManifest(await response?.json().catch(() => undefined))
      if (!manifest.ok) continue
      const { release, files } = manifest.value
      const bank = await cache.match(absoluteUrl(releaseBankUrl(release, files.bank, this.baseUrl)))
      if (bank) return manifest.value
    }
    return undefined
  }

  async loadBank(manifest?: Manifest): Promise<Bank> {
    const current = manifest ?? await this.getManifest()
    return this.loadRelease(current.release, current.files.bank)
  }

  async loadRelease(release: string, fileName = 'bank.json'): Promise<Bank> {
    const key = `${release}/${fileName}`
    let pending = this.banks.get(key)
    if (!pending) {
      pending = this.fetchBank(release, fileName)
      this.banks.set(key, pending)
    }
    try {
      return await pending
    } catch (error) {
      this.banks.delete(key)
      throw error
    }
  }

  private async fetchBank(release: string, fileName: string): Promise<Bank> {
    const url = releaseBankUrl(release, fileName, this.baseUrl)
    const cached = await cachedResponse(url, QUESTION_CACHE) ?? await cachedResponse(url)
    const response = cached ?? await this.fetcher(url, { cache: 'force-cache' })
    const bank = parseBank(await responseJson(response))
    await verifyBankRelease(bank, release)
    return bank
  }

  async loadCurrent(): Promise<{ manifest: Manifest; bank: Bank }> {
    const manifest = await this.getManifest()
    return { manifest, bank: await this.loadBank(manifest) }
  }

  async loadHistorical(release: string): Promise<{ manifest: Manifest; bank: Bank }> {
    const url = archivedManifestUrl(release, this.baseUrl)
    const cached = await cachedResponse(url, QUESTION_CACHE) ?? await cachedResponse(url)
    const response = cached ?? await this.fetcher(url, { cache: 'force-cache' })
    const manifest = parseManifest(await responseJson(response))
    if (manifest.release !== release) throw new Error('历史题库 manifest 与 release 不一致')
    return { manifest, bank: await this.loadBank(manifest) }
  }
}

export { bankUrl }

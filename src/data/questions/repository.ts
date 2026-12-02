import { canonicalJson } from '@/domain/canonical.ts'
import { ContentHashSchema, isSafeBankFileName } from '@/domain/content.ts'
import type { Bank, Manifest } from '@/domain/content.ts'

import { bankUrl, manifestUrl, parseBank, parseManifest } from './release.ts'

export interface QuestionRepositoryOptions {
  baseUrl?: string
  fetcher?: typeof globalThis.fetch
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function absoluteUrl(value: string): string {
  return new URL(value, globalThis.location?.href ?? 'http://localhost/').href
}

async function cachedResponse(url: string): Promise<Response | null> {
  if (typeof globalThis.caches === 'undefined') return null
  return (await globalThis.caches.match(absoluteUrl(url))) ?? null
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
    try {
      const response = await this.fetcher(url, { cache: 'no-cache' })
      return parseManifest(await responseJson(response))
    } catch (networkError) {
      const cached = await cachedResponse(url)
      if (!cached) throw networkError
      return parseManifest(await responseJson(cached))
    }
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
    const cached = await cachedResponse(url)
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
    ContentHashSchema.parse(release)
    const url = `${this.baseUrl}/releases/${release}/manifest.json`
    const cached = await cachedResponse(url)
    const response = cached ?? await this.fetcher(url, { cache: 'force-cache' })
    const manifest = parseManifest(await responseJson(response))
    if (manifest.release !== release) throw new Error('历史题库 manifest 与 release 不一致')
    return { manifest, bank: await this.loadBank(manifest) }
  }
}

export { bankUrl }

import { LocalEventStore } from '@/data/local/event-store.ts'
import { UuidSchema } from '@/domain/primitives.ts'

export interface AuthGateway {
  getUser(): Promise<{ id: string } | null>
  isAllowed(userId: string): Promise<boolean>
  signInWithGitHub(redirectTo: string): Promise<void>
  exchangeCodeForSession(code: string): Promise<void>
  signOut(): Promise<void>
}

export type AuthStatus = 'loading' | 'authenticating' | 'authenticated' | 'not_allowed' | 'signed_out' | 'error'

export interface AuthSnapshot {
  status: AuthStatus
  userId: string | null
  offline: boolean
  error: string | null
}

interface LastAccount {
  userId: string
  verifiedAt: string
  signedOut: boolean
}

interface AuthControllerOptions {
  gateway: AuthGateway
  openStore?: (userId: string) => Promise<LocalEventStore>
  now?: () => Date
  onStopSync?: () => void | Promise<void>
}

type AuthMessage = { type: 'logout' } | { type: 'account_changed'; userId: string }

const LAST_ACCOUNT_KEY = 'cpa-learning.auth.last-account'
const AUTH_CHANNEL = 'cpa-learning.auth.v1'
const consumedCodes = new Set<string>()

export function exactSiteRoot(location: Location = window.location): string {
  let pathname = location.pathname
  if (pathname.endsWith('/index.html')) pathname = pathname.slice(0, -'index.html'.length)
  if (!pathname.endsWith('/')) pathname = `${pathname.slice(0, pathname.lastIndexOf('/') + 1)}/`
  return `${location.origin}${pathname}`
}

function networkFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /offline|network|fetch|failed to fetch|timeout/i.test(message) || (typeof navigator !== 'undefined' && !navigator.onLine)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class AuthController {
  readonly gateway: AuthGateway
  store: LocalEventStore | null = null
  private readonly openStore: (userId: string) => Promise<LocalEventStore>
  private readonly now: () => Date
  private readonly onStopSync: () => void | Promise<void>
  private readonly listeners = new Set<(state: AuthSnapshot) => void>()
  private channel: BroadcastChannel | null = null
  private state: AuthSnapshot = { status: 'loading', userId: null, offline: false, error: null }
  private disposed = false
  private initialization: Promise<void> | null = null

  constructor(options: AuthControllerOptions) {
    this.gateway = options.gateway
    this.openStore = options.openStore ?? (async (userId) => await LocalEventStore.open(userId))
    this.now = options.now ?? (() => new Date())
    this.onStopSync = options.onStopSync ?? (() => {})
  }

  snapshot(): AuthSnapshot {
    return { ...this.state }
  }

  subscribe(listener: (state: AuthSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot())
    return () => { this.listeners.delete(listener) }
  }

  async initialize(): Promise<void> {
    if (this.initialization) return await this.initialization
    const running = this.performInitialize()
    this.initialization = running
    try {
      await running
    } finally {
      if (this.initialization === running) this.initialization = null
    }
  }

  private async performInitialize(): Promise<void> {
    if (this.disposed) return
    if (!this.channel && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(AUTH_CHANNEL)
      this.channel.onmessage = (event: MessageEvent<AuthMessage>) => { void this.receive(event.data) }
    }
    this.update({ status: 'loading', error: null })
    const params = new URLSearchParams(window.location.search)
    const oauthError = params.get('error')
    const codes = params.getAll('code')
    if (!oauthError && codes.length === 0 && params.has('state')) {
      this.clearOAuthQuery()
      this.update({ status: 'signed_out', error: '登录回调缺少 code，请重试' })
      return
    }
    if (oauthError || codes.length > 0) {
      if (oauthError) {
        this.clearOAuthQuery()
        this.update({ status: 'signed_out', error: oauthError === 'access_denied' ? '登录已取消，可以重试' : 'GitHub 登录失败，可以重试' })
        return
      }
      if (codes.length !== 1 || !codes[0]) {
        this.clearOAuthQuery()
        this.update({ status: 'signed_out', error: '登录回调必须且只能携带一个 code，请重试' })
        return
      }
      const code = codes[0]
      if (consumedCodes.has(code)) {
        this.clearOAuthQuery()
        this.update({ status: 'signed_out', error: '此登录 code 已使用，请重新登录' })
        return
      }
      consumedCodes.add(code)
      this.update({ status: 'authenticating' })
      try {
        await this.gateway.exchangeCodeForSession(code)
        this.clearOAuthQuery()
      } catch (error) {
        this.clearOAuthQuery()
        this.update({ status: 'signed_out', error: `登录交换失败，可以重试：${message(error)}` })
        return
      }
    }
    try {
      const user = await this.gateway.getUser()
      if (!user) {
        this.rememberSignedOut()
        this.update({ status: 'signed_out', userId: null, offline: false })
        return
      }
      await this.verifyAndOpen(user.id, false)
      if (this.state.status === 'authenticated') this.channel?.postMessage({ type: 'account_changed', userId: user.id } satisfies AuthMessage)
    } catch (error) {
      if (networkFailure(error)) await this.restoreOffline()
      else this.update({ status: 'error', error: `无法验证账号，请重试：${message(error)}` })
    }
  }

  async login(): Promise<void> {
    this.update({ status: 'authenticating', error: null, offline: false })
    try {
      await this.gateway.signInWithGitHub(exactSiteRoot())
    } catch (error) {
      this.update({ status: 'signed_out', error: `无法启动 GitHub 登录，请重试：${message(error)}` })
    }
  }

  async retry(): Promise<void> {
    await this.initialize()
  }

  async switchAccount(userId: string, broadcast = true): Promise<void> {
    let current: { id: string } | null
    try {
      current = await this.gateway.getUser()
    } catch (error) {
      if (networkFailure(error)) throw new Error('切换账号必须联网验证', { cause: error })
      throw error
    }
    if (current?.id !== userId) throw new Error('切换账号必须联网，并以当前 Supabase 会话完成验证')
    await this.verifyAndOpen(UuidSchema.parse(userId), broadcast)
  }

  async logout(broadcast = true): Promise<void> {
    await this.onStopSync()
    if (this.store) await this.store.lockAccount()
    const userId = this.state.userId
    if (userId) this.saveLastAccount({ userId, verifiedAt: await this.store?.identity().then((identity) => identity.last_verified_at ?? this.now().toISOString()) ?? this.now().toISOString(), signedOut: true })
    else this.rememberSignedOut()
    if (broadcast) this.channel?.postMessage({ type: 'logout' } satisfies AuthMessage)
    this.update({ status: 'signed_out', userId: null, offline: false, error: null })
    try {
      await this.gateway.signOut()
    } catch {
      // Local logout is authoritative while offline. The next online startup
      // still verifies the current Supabase user before any workspace unlock.
    }
  }

  async handleAuthExpired(): Promise<void> {
    await this.onStopSync()
    if (this.store) await this.store.lockAccount().catch(() => {})
    this.rememberSignedOut()
    this.update({ status: 'signed_out', userId: null, error: '登录已失效，请重新登录', offline: false })
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.channel?.close()
    this.listeners.clear()
    if (this.store) await this.store.close()
  }

  private async verifyAndOpen(userId: string, broadcast: boolean): Promise<void> {
    const allowed = await this.gateway.isAllowed(userId)
    if (!allowed) {
      if (this.store) {
        await this.onStopSync()
        await this.store.lockAccount()
      }
      this.update({ status: 'not_allowed', userId, offline: false, error: null })
      return
    }
    if (this.store?.ownerUserId !== userId) {
      if (this.store) {
        await this.onStopSync()
        await this.store.lockAccount()
      }
      const next = await this.openStore(userId)
      this.store = next
    }
    const verifiedAt = this.now().toISOString()
    await this.store?.unlockAccount(verifiedAt)
    this.saveLastAccount({ userId, verifiedAt, signedOut: false })
    this.update({ status: 'authenticated', userId, offline: false, error: null })
    if (broadcast) this.channel?.postMessage({ type: 'account_changed', userId } satisfies AuthMessage)
  }

  private async restoreOffline(): Promise<void> {
    const last = this.readLastAccount()
    if (!last || last.signedOut) {
      this.update({ status: 'signed_out', userId: null, offline: true, error: null })
      return
    }
    try {
      const store = await this.openStore(last.userId)
      const identity = await store.identity()
      if (identity.locked || identity.last_verified_at !== last.verifiedAt) {
        await store.close()
        this.update({ status: 'signed_out', userId: null, offline: true, error: '此设备没有可离线恢复的已验证账号' })
        return
      }
      this.store = store
      this.update({ status: 'authenticated', userId: last.userId, offline: true, error: null })
    } catch {
      this.update({ status: 'error', userId: null, offline: true, error: '离线账号空间不可用，请联网重试' })
    }
  }

  private async receive(data: AuthMessage): Promise<void> {
    if (this.disposed) return
    if (data.type === 'logout') {
      await this.logout(false)
    } else if (data.userId !== this.state.userId) {
      try {
        await this.switchAccount(data.userId, false)
      } catch {
        await this.onStopSync()
        if (this.store) await this.store.lockAccount().catch(() => {})
        this.update({ status: 'error', offline: true, error: '另一标签页切换了账号；本标签页必须联网验证后才能继续' })
      }
    }
  }

  private clearOAuthQuery(): void {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`)
  }

  private readLastAccount(): LastAccount | null {
    try {
      const raw = window.localStorage.getItem(LAST_ACCOUNT_KEY)
      if (!raw) return null
      const value = JSON.parse(raw) as Partial<LastAccount>
      const userId = UuidSchema.parse(value.userId)
      if (typeof value.verifiedAt !== 'string' || typeof value.signedOut !== 'boolean') return null
      return { userId, verifiedAt: value.verifiedAt, signedOut: value.signedOut }
    } catch {
      return null
    }
  }

  private saveLastAccount(value: LastAccount): void {
    window.localStorage.setItem(LAST_ACCOUNT_KEY, JSON.stringify(value))
  }

  private rememberSignedOut(): void {
    const previous = this.readLastAccount()
    if (previous) this.saveLastAccount({ ...previous, signedOut: true })
  }

  private update(patch: Partial<AuthSnapshot>): void {
    this.state = { ...this.state, ...patch }
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
  }
}

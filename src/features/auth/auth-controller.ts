import type { LocalEventStore } from '@/data/local/event-store.ts'
import { UuidSchema } from '@/domain/primitives.ts'

export interface AuthUser {
  id: string
  displayName?: string | undefined
  isAnonymous?: boolean | undefined
  loginUsername?: string | undefined
}

export type PasswordAuthAction = 'sign-in' | 'sign-up'

export interface AuthGateway {
  getUser(): Promise<AuthUser | null>
  updateDisplayName(userId: string, displayName: string): Promise<AuthUser>
  signInWithGitHub(redirectTo: string): Promise<void>
  exchangeCodeForSession(code: string): Promise<void>
  signOut(): Promise<void>
  authenticateWithPassword?(action: PasswordAuthAction, username: string, password: string): Promise<string>
  setPassword?(userId: string, username: string, password: string): Promise<string>
}

export type AuthStatus = 'loading' | 'authenticating' | 'authenticated' | 'signed_out' | 'error'

export interface AuthSnapshot {
  status: AuthStatus
  userId: string | null
  offline: boolean
  error: string | null
  displayName?: string | undefined
  isAnonymous?: boolean | undefined
  loginUsername?: string | undefined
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

type AuthMessage =
  | { type: 'logout'; source: string; generation: number }
  | { type: 'account_changed'; source: string; generation: number; userId: string }
type AuthBroadcast = { type: 'logout' } | { type: 'account_changed'; userId: string }

const LAST_ACCOUNT_KEY = 'cpa-learning.auth.last-account'
const AUTH_CHANNEL = 'cpa-learning.auth.v1'
const consumedCodes = new Set<string>()

class StaleAuthOperation extends Error {
  constructor() { super('Auth operation was superseded') }
}

export function exactSiteRoot(location: Location = window.location): string {
  let pathname = location.pathname
  if (pathname.endsWith('/index.html')) pathname = pathname.slice(0, -'index.html'.length)
  if (!pathname.endsWith('/')) pathname = `${pathname}/`
  return `${location.origin}${pathname}`
}

function networkFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /offline|network|fetch|failed to fetch|load failed|timeout/i.test(message) || (typeof navigator !== 'undefined' && !navigator.onLine)
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function stale(error: unknown): boolean {
  return error instanceof StaleAuthOperation
}

export class AuthController {
  readonly gateway: AuthGateway
  store: LocalEventStore | null = null
  private readonly openStore: (userId: string) => Promise<LocalEventStore>
  private readonly now: () => Date
  private readonly onStopSync: () => void | Promise<void>
  private readonly listeners = new Set<(state: AuthSnapshot) => void>()
  private readonly source = globalThis.crypto.randomUUID()
  private readonly receivedGenerations = new Map<string, number>()
  private channel: BroadcastChannel | null = null
  private state: AuthSnapshot = { status: 'loading', userId: null, offline: false, error: null }
  private disposed = false
  private generation = 0
  private queue: Promise<void> = Promise.resolve()
  private initialization: Promise<void> | null = null

  constructor(options: AuthControllerOptions) {
    this.gateway = options.gateway
    this.openStore = options.openStore ?? (async (userId) => {
      const { LocalEventStore } = await import('@/data/local/event-store.ts')
      return LocalEventStore.open(userId)
    })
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

  private enqueue<T>(callback: (generation: number) => Promise<T>): Promise<T> {
    const generation = ++this.generation
    const running = this.queue.then(async () => await callback(generation))
    this.queue = running.then(() => undefined, () => undefined)
    return running
  }

  private assertCurrent(generation: number): void {
    if (this.disposed || generation !== this.generation) throw new StaleAuthOperation()
  }

  async initialize(): Promise<void> {
    if (this.initialization) return await this.initialization
    const running = this.enqueue(async (generation) => {
      try { await this.performInitialize(generation) } catch (error) { if (!stale(error)) throw error }
    })
    this.initialization = running
    try {
      await running
    } finally {
      if (this.initialization === running) this.initialization = null
    }
  }

  private ensureChannel(): void {
    if (this.disposed || this.channel || typeof BroadcastChannel === 'undefined') return
    this.channel = new BroadcastChannel(AUTH_CHANNEL)
    this.channel.onmessage = (event: MessageEvent<AuthMessage>) => { void this.receive(event.data) }
  }

  private async performInitialize(generation: number): Promise<void> {
    this.assertCurrent(generation)
    this.ensureChannel()
    const reconnecting = this.state.status === 'authenticated' && this.state.offline
    if (!reconnecting) this.update({ status: 'loading', error: null })
    const params = new URLSearchParams(window.location.search)
    const oauthError = params.get('error')
    const codes = params.getAll('code')
    let completedOAuthExchange = false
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
        completedOAuthExchange = true
        this.assertCurrent(generation)
      } catch (error) {
        if (!stale(error)) this.update({ status: 'signed_out', error: `登录交换失败，可以重试：${message(error)}` })
        return
      } finally {
        this.clearOAuthQuery()
      }
    }
    try {
      const user = await this.gateway.getUser()
      this.assertCurrent(generation)
      if (!user) {
        if (this.store) await this.store.lockAccount()
        this.assertCurrent(generation)
        this.rememberSignedOut()
        this.update({ status: 'signed_out', userId: null, offline: false })
        return
      }
      const last = this.readLastAccount()
      if (!completedOAuthExchange && last?.signedOut && last.userId === user.id) {
        if (this.store) {
          await this.onStopSync()
          await this.store.lockAccount()
        }
        this.assertCurrent(generation)
        this.update({ status: 'signed_out', userId: null, offline: false, error: null })
        return
      }
      await this.openWorkspace(user, true, generation)
    } catch (error) {
      if (stale(error)) return
      if (!this.disposed && generation !== this.generation) return
      if (networkFailure(error)) {
        if (!reconnecting) await this.restoreOffline(generation)
      } else this.update({ status: 'error', error: `无法验证账号，请重试：${message(error)}` })
    }
  }

  async login(): Promise<void> {
    await this.enqueue(async (generation) => {
      this.update({ status: 'authenticating', error: null, offline: false })
      try {
        await this.gateway.signInWithGitHub(exactSiteRoot())
        this.assertCurrent(generation)
      } catch (error) {
        if (!stale(error)) this.update({ status: 'signed_out', error: `无法启动 GitHub 登录，请重试：${message(error)}` })
      }
    })
  }

  async retry(): Promise<void> {
    await this.initialize()
  }

  async authenticateWithPassword(action: PasswordAuthAction, username: string, password: string): Promise<void> {
    await this.enqueue(async (generation) => {
      this.assertCurrent(generation)
      if (!this.gateway.authenticateWithPassword) throw new Error('暂时无法使用密码登录。')
      this.ensureChannel()
      const userId = await this.gateway.authenticateWithPassword(action, username, password)
      this.assertCurrent(generation)
      await this.performSwitchAccount(userId, true, generation)
    }).catch((error: unknown) => { if (!stale(error)) throw error })
  }

  async savePassword(username: string, password: string): Promise<void> {
    const { userId, status, offline, isAnonymous } = this.state
    if (!userId || status !== 'authenticated' || offline || isAnonymous) throw new Error('请联网登录后设置密码。')
    await this.enqueue(async (generation) => {
      this.assertCurrent(generation)
      if (!this.gateway.setPassword || this.state.userId !== userId) throw new Error('暂时无法设置密码。')
      const loginUsername = await this.gateway.setPassword(userId, username, password)
      this.assertCurrent(generation)
      this.update({ loginUsername })
    }).catch((error: unknown) => { if (!stale(error)) throw error })
  }

  async saveDisplayName(value: string): Promise<void> {
    const displayName = value.trim()
    if (!displayName || displayName.length > 32) throw new Error('请输入 1 到 32 个字符的用户名')
    const { userId, status, offline } = this.state
    if (!userId || status !== 'authenticated' || offline) throw new Error('请联网登录后保存用户名')
    await this.enqueue(async (generation) => {
      this.assertCurrent(generation)
      if (this.state.userId !== userId || this.state.status !== 'authenticated' || this.state.offline) throw new Error('当前账号已变更，请重新登录')
      const user = await this.gateway.updateDisplayName(userId, displayName)
      this.assertCurrent(generation)
      if (user.id !== userId) throw new Error('当前账号已变更，请重新登录')
      this.update({ displayName: user.displayName })
    })
  }

  async switchAccount(userId: string, broadcast = true): Promise<void> {
    await this.enqueue(async (generation) => { await this.performSwitchAccount(userId, broadcast, generation) })
  }

  private async performSwitchAccount(userId: string, broadcast: boolean, generation: number): Promise<void> {
    let current: AuthUser | null
    try {
      current = await this.gateway.getUser()
    } catch (error) {
      if (networkFailure(error)) throw new Error('切换账号必须联网验证', { cause: error })
      throw error
    }
    this.assertCurrent(generation)
    if (current?.id !== userId) throw new Error('切换账号必须联网，并以当前 Supabase 会话完成验证')
    await this.openWorkspace({ ...current, id: UuidSchema.parse(userId) }, broadcast, generation)
  }

  async logout(broadcast = true): Promise<void> {
    await this.enqueue(async (generation) => { await this.performLogout(broadcast, generation) })
  }

  private async performLogout(broadcast: boolean, generation: number): Promise<void> {
    await this.onStopSync()
    this.assertCurrent(generation)
    if (this.store) await this.store.lockAccount()
    this.assertCurrent(generation)
    const userId = this.state.userId ?? this.store?.ownerUserId ?? this.readLastAccount()?.userId ?? null
    if (userId) {
      const verifiedAt = await this.store?.identity().then((identity) => identity.last_verified_at ?? this.now().toISOString()) ?? this.readLastAccount()?.verifiedAt ?? this.now().toISOString()
      this.assertCurrent(generation)
      this.saveLastAccount({ userId, verifiedAt, signedOut: true })
    } else {
      this.rememberSignedOut()
    }
    if (broadcast) this.broadcast({ type: 'logout' }, generation)
    this.update({ status: 'signed_out', userId: null, offline: false, error: null })
    try {
      await this.gateway.signOut()
    } catch {
      // The durable signedOut marker prevents a stale online session from
      // reopening this workspace after an offline/local logout.
    }
  }

  async handleAuthExpired(): Promise<void> {
    await this.enqueue(async (generation) => {
      await this.onStopSync()
      this.assertCurrent(generation)
      if (this.store) await this.store.lockAccount().catch(() => {})
      this.rememberSignedOut()
      this.update({ status: 'signed_out', userId: null, error: '登录已失效，请重新登录', offline: false })
    }).catch((error: unknown) => { if (!stale(error)) throw error })
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.generation += 1
    this.channel?.close()
    this.listeners.clear()
    await this.queue
    if (this.store) await this.store.close()
  }

  private async openWorkspace({ id: userId, displayName, isAnonymous, loginUsername }: AuthUser, broadcast: boolean, generation: number): Promise<void> {
    if (this.store?.ownerUserId !== userId) {
      if (this.store) {
        await this.onStopSync()
        this.assertCurrent(generation)
        await this.store.lockAccount()
        this.assertCurrent(generation)
      }
      const next = await this.openStore(userId)
      if (this.disposed || generation !== this.generation) {
        await next.close()
        throw new StaleAuthOperation()
      }
      this.store = next
    }
    const verifiedAt = this.now().toISOString()
    await this.store?.unlockAccount(verifiedAt)
    this.assertCurrent(generation)
    this.saveLastAccount({ userId, verifiedAt, signedOut: false })
    this.update({ status: 'authenticated', userId, displayName, isAnonymous, loginUsername, offline: false, error: null })
    if (broadcast) this.broadcast({ type: 'account_changed', userId }, generation)
  }

  private async restoreOffline(generation: number): Promise<void> {
    const last = this.readLastAccount()
    if (!last || last.signedOut) {
      this.update({ status: 'signed_out', userId: null, offline: true, error: null })
      return
    }
    try {
      const store = await this.openStore(last.userId)
      if (this.disposed || generation !== this.generation) {
        await store.close()
        return
      }
      const identity = await store.identity()
      this.assertCurrent(generation)
      if (identity.locked || identity.last_verified_at !== last.verifiedAt) {
        await store.close()
        this.update({ status: 'signed_out', userId: null, offline: true, error: '此设备没有可离线恢复的已验证账号' })
        return
      }
      this.store = store
      this.update({ status: 'authenticated', userId: last.userId, offline: true, error: null })
    } catch (error) {
      if (!stale(error)) this.update({ status: 'error', userId: null, offline: true, error: '离线账号空间不可用，请联网重试' })
    }
  }

  private async receive(data: AuthMessage): Promise<void> {
    if (this.disposed || data.source === this.source || !Number.isInteger(data.generation)) return
    if (data.generation <= (this.receivedGenerations.get(data.source) ?? -1)) return
    this.receivedGenerations.set(data.source, data.generation)
    try {
      await this.enqueue(async (generation) => {
        if (data.type === 'logout') await this.performLogout(false, generation)
        else if (data.userId !== this.state.userId) await this.performSwitchAccount(data.userId, false, generation)
      })
    } catch (error) {
      if (stale(error) || this.disposed) return
      await this.onStopSync()
      if (this.store) await this.store.lockAccount().catch(() => {})
      this.update({ status: 'error', offline: true, error: '另一标签页切换了账号；本标签页必须联网验证后才能继续' })
    }
  }

  private broadcast(message: AuthBroadcast, generation: number): void {
    this.assertCurrent(generation)
    this.ensureChannel()
    this.channel?.postMessage({ ...message, source: this.source, generation })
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
    if (this.state.status !== 'authenticated') {
      delete this.state.displayName
      delete this.state.loginUsername
    }
    if (this.state.status !== 'authenticated' || this.state.offline) delete this.state.isAnonymous
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
  }
}

import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthController, exactSiteRoot } from '@/features/auth/auth-controller.ts'
import type { AuthGateway, AuthUser } from '@/features/auth/auth-controller.ts'
import { hashedCheckpoint, openStore } from '../local/helpers.ts'
import { ids } from '../domain/fixtures.ts'

class FakeAuth implements AuthGateway {
  userId: string | null = ids.user
  displayName?: string
  online = true
  exchanges: string[] = []
  exchangeError: Error | null = null
  signOutCalls = 0
  redirects: string[] = []

  async getUser(): Promise<AuthUser | null> {
    if (!this.online) throw new Error('offline')
    return this.userId === null ? null : { id: this.userId, displayName: this.displayName }
  }

  async updateDisplayName(userId: string, displayName: string): Promise<AuthUser> {
    if (!this.online || this.userId !== userId) throw new Error('account unavailable')
    this.displayName = displayName
    return { id: userId, displayName }
  }

  async signInWithGitHub(redirectTo: string): Promise<void> { this.redirects.push(redirectTo) }
  async exchangeCodeForSession(code: string): Promise<void> { this.exchanges.push(code); if (this.exchangeError) throw this.exchangeError }
  async signOut(): Promise<void> { this.signOutCalls += 1; this.userId = null }
}

const controllers: AuthController[] = []
let authDatabaseSequence = 0
let testNamespace = 0
beforeEach(() => { testNamespace = ++authDatabaseSequence })
afterEach(async () => {
  for (const controller of controllers.splice(0)) await controller.dispose()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

function controller(auth: AuthGateway, stopSync = vi.fn()): AuthController {
  const value = new AuthController({ gateway: auth, onStopSync: stopSync, openStore: (userId) => openStore({ databaseName: `test-auth-${testNamespace}-${userId}` }, userId) })
  controllers.push(value)
  return value
}

describe('Auth coordination with real local account stores', () => {
  it('sets password credentials on the existing account and reopens its workspace after logout', async () => {
    const auth = new FakeAuth()
    const setPassword = vi.fn(async () => 'cpa-learner')
    const authenticateWithPassword = vi.fn(async () => {
      auth.userId = ids.user
      return ids.user
    })
    const subject = controller(Object.assign(auth, { setPassword, authenticateWithPassword }))
    await subject.initialize()
    const existing = subject.store
    await subject.savePassword('CPA-Learner', 'test-password')
    expect(setPassword).toHaveBeenCalledWith(ids.user, 'CPA-Learner', 'test-password')
    expect(subject.snapshot().loginUsername).toBe('cpa-learner')

    await subject.logout()
    expect(subject.snapshot().loginUsername).toBeUndefined()
    await subject.authenticateWithPassword('sign-in', 'cpa-learner', 'test-password')
    expect(subject.snapshot()).toMatchObject({ status: 'authenticated', userId: ids.user })
    expect(subject.store).toBe(existing)
    expect(await subject.store?.identity()).toMatchObject({ locked: false })
  })

  it('validates, saves, and restores the display name from the account', async () => {
    const auth = new FakeAuth()
    const subject = controller(auth)
    await expect(subject.saveDisplayName('小明')).rejects.toThrow('联网登录')
    await subject.initialize()
    await expect(subject.saveDisplayName(' '.repeat(4))).rejects.toThrow('1 到 32')
    await subject.saveDisplayName(' 小明 ')
    expect(subject.snapshot().displayName).toBe('小明')
    const reloaded = controller(auth)
    await reloaded.initialize()
    expect(reloaded.snapshot().displayName).toBe('小明')
    await reloaded.logout()
    expect(reloaded.snapshot().displayName).toBeUndefined()
  })

  it('uses the exact /cpass/ site root even when the current URL has no trailing slash', async () => {
    window.history.replaceState(null, '', '/cpass')
    const auth = new FakeAuth()
    auth.userId = null
    const subject = controller(auth)
    await subject.login()
    expect(auth.redirects).toEqual([`${window.location.origin}/cpass/`])
    expect(exactSiteRoot()).toBe(`${window.location.origin}/cpass/`)
    window.history.replaceState(null, '', '/cpass/index.html#/practice')
    expect(exactSiteRoot()).toBe(`${window.location.origin}/cpass/`)
  })

  it('opens a new workspace on the first PKCE login and preserves the HashRouter route', async () => {
    window.history.replaceState(null, '', '/?code=once&other=1#/practice/123')
    const auth = new FakeAuth()
    const subject = controller(auth)
    await subject.initialize()
    expect(auth.exchanges).toEqual(['once'])
    expect(window.location.search).toBe('')
    expect(window.location.hash).toBe('#/practice/123')
    expect(subject.snapshot()).toMatchObject({ status: 'authenticated', userId: ids.user })
    expect(await subject.store?.identity()).toMatchObject({ locked: false, last_verified_at: expect.any(String) })
    await subject.initialize()
    expect(auth.exchanges).toEqual(['once'])
  })

  it('makes cancellation, missing, failed and duplicate codes retryable without retaining credentials', async () => {
    const auth = new FakeAuth()
    window.history.replaceState(null, '', '/?error=access_denied#/')
    const subject = controller(auth)
    await subject.initialize()
    expect(subject.snapshot()).toMatchObject({ status: 'signed_out', error: expect.stringContaining('重试') })
    expect(window.location.search).toBe('')

    window.history.replaceState(null, '', '/?state=without-code#/')
    await subject.retry()
    expect(subject.snapshot().error).toContain('缺少 code')

    window.history.replaceState(null, '', '/?code=failed-code#/')
    auth.exchangeError = new Error('exchange failed')
    await subject.retry()
    expect(subject.snapshot().error).toContain('可以重试')
    expect(window.location.search).toBe('')

    auth.exchangeError = null
    window.history.replaceState(null, '', '/?code=failed-code#/')
    await subject.retry()
    expect(auth.exchanges).toEqual(['failed-code'])
    expect(subject.snapshot().error).toContain('已使用')
  })

  it('coordinates logout across tabs and locks both real local stores', async () => {
    const firstAuth = new FakeAuth()
    const secondAuth = new FakeAuth()
    const first = controller(firstAuth)
    const second = controller(secondAuth)
    await Promise.all([first.initialize(), second.initialize()])
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000090', '2026-12-01T00:00:00.000Z')
    await first.store?.appendEvents([event])
    await first.logout()
    await vi.waitFor(() => expect(second.snapshot().status).toBe('signed_out'))
    expect(await first.store?.identity()).toMatchObject({ locked: true })
    expect(await second.store?.identity()).toMatchObject({ locked: true })
    expect(await first.store?.db.events.count()).toBe(1)
    expect(await second.store?.db.events.count()).toBe(1)
    expect(await first.store?.db.events.get(event.event_id)).toMatchObject({ event_hash: event.event_hash })
  })

  it('broadcasts a newly verified OAuth account so existing tabs switch together', async () => {
    const firstAuth = new FakeAuth()
    const secondAuth = new FakeAuth()
    const first = controller(firstAuth)
    const second = controller(secondAuth)
    await first.initialize()
    const originalStore = first.store!
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000092', '2026-12-01T00:00:00.000Z')
    await originalStore.appendEvents([event])
    const otherUser = '10000000-0000-4000-8000-000000000099'
    firstAuth.userId = otherUser
    secondAuth.userId = otherUser
    await second.initialize()
    await vi.waitFor(() => expect(first.snapshot()).toMatchObject({ status: 'authenticated', userId: otherUser }))
    expect(await first.store?.identity()).toMatchObject({ owner_user_id: otherUser, locked: false })
    expect(await first.store?.getAllEvents()).toEqual([])
    expect(await originalStore.identity()).toMatchObject({ locked: true })
    expect(await originalStore.db.events.get(event.event_id)).toBeTruthy()
  })

  it('fences a delayed account verification when logout starts before its response', async () => {
    const auth = new FakeAuth()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const getUser = auth.getUser.bind(auth)
    vi.spyOn(auth, 'getUser').mockImplementation(async () => { await gate; return await getUser() })
    const subject = controller(auth)
    const initializing = subject.initialize()
    await vi.waitFor(() => expect(auth.getUser).toHaveBeenCalled())
    const loggingOut = subject.logout()
    release()
    await Promise.all([initializing, loggingOut])
    expect(subject.snapshot().status).toBe('signed_out')
    expect(subject.store).toBeNull()
  })

  it('serializes a broadcast account change with logout and retains the original account data', async () => {
    const firstAuth = new FakeAuth()
    const secondAuth = new FakeAuth()
    const first = controller(firstAuth)
    const second = controller(secondAuth)
    await first.initialize()
    const event = await hashedCheckpoint('20000000-0000-4000-8000-000000000091', '2026-12-01T00:00:00.000Z')
    await first.store?.appendEvents([event])
    const otherUser = '10000000-0000-4000-8000-000000000099'
    firstAuth.userId = otherUser
    secondAuth.userId = otherUser
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const getUser = firstAuth.getUser.bind(firstAuth)
    vi.spyOn(firstAuth, 'getUser').mockImplementation(async () => { await gate; return await getUser() })
    const switching = second.switchAccount(otherUser)
    await vi.waitFor(() => expect(firstAuth.getUser).toHaveBeenCalled())
    const loggingOut = first.logout()
    release()
    await Promise.all([switching, loggingOut])
    expect(first.snapshot().status).toBe('signed_out')
    expect(await first.store?.db.events.get(event.event_id)).toBeTruthy()
    expect(await first.store?.identity()).toMatchObject({ locked: true })
  })

  it('keeps the workspace closed without an authenticated user', async () => {
    const auth = new FakeAuth()
    auth.userId = null
    const subject = controller(auth)
    await subject.initialize()
    expect(subject.snapshot().status).toBe('signed_out')
    expect(subject.store).toBeNull()
  })

  it('allows only the last verified non-signed-out account offline', async () => {
    const auth = new FakeAuth()
    const first = controller(auth)
    await first.initialize()
    await first.dispose()
    auth.online = false
    const offline = controller(auth)
    await offline.initialize()
    expect(offline.snapshot()).toMatchObject({ status: 'authenticated', userId: ids.user, offline: true })
    await offline.logout()
    auth.online = true
    auth.userId = ids.user
    const afterLogout = controller(auth)
    await afterLogout.initialize()
    expect(afterLogout.snapshot().status).toBe('signed_out')

    window.history.replaceState(null, '', '/?code=explicit-relogin#/')
    await afterLogout.retry()
    expect(afterLogout.snapshot()).toMatchObject({ status: 'authenticated', userId: ids.user })
    expect(auth.exchanges).toContain('explicit-relogin')
  })

  it('requires online verification to switch accounts', async () => {
    const auth = new FakeAuth()
    const subject = controller(auth)
    await subject.initialize()
    auth.online = false
    auth.userId = '10000000-0000-4000-8000-000000000099'
    await expect(subject.switchAccount(auth.userId)).rejects.toThrow('联网')
    expect(subject.snapshot().userId).toBe(ids.user)
  })

  it('stops sync before local lock and signOut, retaining data and allowing local offline logout', async () => {
    const auth = new FakeAuth()
    const calls: string[] = []
    const subject = new AuthController({
      gateway: auth,
      openStore: (userId) => openStore({ databaseName: `test-auth-${testNamespace}-${userId}` }, userId),
      onStopSync: async () => { calls.push('stop') },
    })
    controllers.push(subject)
    await subject.initialize()
    await subject.store?.appendEvents([])
    auth.online = false
    vi.spyOn(auth, 'signOut').mockRejectedValue(new Error('offline'))
    await subject.logout()
    expect(calls).toEqual(['stop'])
    expect(await subject.store?.identity()).toMatchObject({ locked: true })
    expect(subject.snapshot().status).toBe('signed_out')
  })
})

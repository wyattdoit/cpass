import 'fake-indexeddb/auto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthController } from '@/features/auth/auth-controller.ts'
import type { AuthGateway } from '@/features/auth/auth-controller.ts'
import { openStore } from '../local/helpers.ts'
import { ids } from '../domain/fixtures.ts'

class FakeAuth implements AuthGateway {
  userId: string | null = ids.user
  allowed = true
  online = true
  exchanges: string[] = []
  exchangeError: Error | null = null
  signOutCalls = 0

  async getUser(): Promise<{ id: string } | null> {
    if (!this.online) throw new Error('offline')
    return this.userId === null ? null : { id: this.userId }
  }

  async isAllowed(userId: string): Promise<boolean> {
    if (!this.online) throw new Error('offline')
    return userId === this.userId && this.allowed
  }

  async signInWithGitHub(redirectTo: string): Promise<void> { void redirectTo }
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
  it('exchanges one PKCE code, removes query parameters and preserves the HashRouter route', async () => {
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
    await first.logout()
    await vi.waitFor(() => expect(second.snapshot().status).toBe('signed_out'))
    expect(await first.store?.identity()).toMatchObject({ locked: true })
    expect(await second.store?.identity()).toMatchObject({ locked: true })
    expect(await first.store?.db.events.count()).toBe(0)
  })

  it('broadcasts a newly verified OAuth account so existing tabs switch together', async () => {
    const firstAuth = new FakeAuth()
    const secondAuth = new FakeAuth()
    const first = controller(firstAuth)
    const second = controller(secondAuth)
    await first.initialize()
    const otherUser = '10000000-0000-4000-8000-000000000099'
    firstAuth.userId = otherUser
    secondAuth.userId = otherUser
    await second.initialize()
    await vi.waitFor(() => expect(first.snapshot()).toMatchObject({ status: 'authenticated', userId: otherUser }))
    expect(await first.store?.identity()).toMatchObject({ owner_user_id: otherUser, locked: false })
  })

  it('shows not-allowed without opening a local workspace', async () => {
    const auth = new FakeAuth()
    auth.allowed = false
    const subject = controller(auth)
    await subject.initialize()
    expect(subject.snapshot().status).toBe('not_allowed')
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
    auth.userId = ids.user
    const afterLogout = controller(auth)
    await afterLogout.initialize()
    expect(afterLogout.snapshot().status).toBe('signed_out')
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

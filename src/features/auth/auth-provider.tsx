import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

import { useAppConfig } from '@/app/config.ts'
import { createSupabaseBrowserClient } from '@/data/supabase/client.ts'
import { SupabaseEventApi } from '@/data/supabase/event-api.ts'
import type { EventGateway } from '@/data/supabase/event-api.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'
import type { SyncEngineOptions } from '@/data/sync/sync-engine.ts'

import { AuthController } from './auth-controller.ts'
import type { AuthGateway, AuthSnapshot } from './auth-controller.ts'
import { SupabaseAuthGateway } from './supabase-auth-gateway.ts'
import { AuthContext } from './auth-context.ts'
import type { AuthContextValue } from './auth-context.ts'

const unavailable: AuthSnapshot = { status: 'signed_out', userId: null, offline: false, error: 'Supabase 公开 URL 和 publishable key 均完整配置后才能登录' }
const activeSync = new WeakMap<AuthController, SyncEngine>()
const pendingDispose = new WeakMap<AuthController, ReturnType<typeof setTimeout>>()
const pendingStop = new WeakMap<SyncEngine, ReturnType<typeof setTimeout>>()

export interface AuthProviderProps {
  children: ReactNode
  gateway?: AuthGateway
  eventGateway?: EventGateway
  createSyncEngine?: (options: SyncEngineOptions) => SyncEngine
}

export function AuthProvider({ children, gateway: suppliedGateway, eventGateway: suppliedEventGateway, createSyncEngine }: AuthProviderProps) {
  const config = useAppConfig()
  const client = useMemo(() => createSupabaseBrowserClient({ url: config.supabaseUrl, publishableKey: config.supabasePublishableKey }), [config.supabaseUrl, config.supabasePublishableKey])
  const gateway = useMemo(() => suppliedGateway ?? (client ? new SupabaseAuthGateway(client) : null), [client, suppliedGateway])
  const eventGateway = useMemo(() => suppliedEventGateway ?? (client ? new SupabaseEventApi(client) : null), [client, suppliedEventGateway])
  const [observed, setObserved] = useState<AuthSnapshot>(unavailable)
  const controller = useMemo(() => {
    if (!gateway) return null
    const instance = new AuthController({ gateway, onStopSync: async () => { await activeSync.get(instance)?.stop() } })
    return instance
  }, [gateway])
  const state = controller ? observed : unavailable
  const store = controller?.store ?? null
  const sync = useMemo(() => {
    if (!controller || !store || !eventGateway || state.status !== 'authenticated' || state.offline || state.userId !== store.ownerUserId) return null
    const options: SyncEngineOptions = { store, gateway: eventGateway, onAuthRequired: () => { void controller.handleAuthExpired() } }
    return createSyncEngine ? createSyncEngine(options) : new SyncEngine(options)
  }, [controller, createSyncEngine, eventGateway, state.offline, state.status, state.userId, store])

  useEffect(() => {
    if (!controller) return
    const pending = pendingDispose.get(controller)
    if (pending) clearTimeout(pending)
    pendingDispose.delete(controller)
    const unsubscribe = controller.subscribe(setObserved)
    const reconnect = () => {
      const snapshot = controller.snapshot()
      if (snapshot.status === 'authenticated' && snapshot.offline && navigator.onLine) void controller.retry()
    }
    window.addEventListener('online', reconnect)
    window.addEventListener('focus', reconnect)
    void controller.initialize()
    return () => {
      window.removeEventListener('online', reconnect)
      window.removeEventListener('focus', reconnect)
      unsubscribe()
      pendingDispose.set(controller, setTimeout(() => {
        pendingDispose.delete(controller)
        void controller.dispose()
      }, 0))
    }
  }, [controller])

  useEffect(() => {
    if (sync) {
      const pending = pendingStop.get(sync)
      if (pending) clearTimeout(pending)
      pendingStop.delete(sync)
    }
    if (controller && sync) activeSync.set(controller, sync)
    const unsubscribe = sync ? store?.onNewEvents((events) => sync.notifyNewEvents(events)) : undefined
    sync?.start()
    return () => {
      unsubscribe?.()
      if (controller) activeSync.delete(controller)
      if (sync) pendingStop.set(sync, setTimeout(() => {
        pendingStop.delete(sync)
        void sync.stop()
      }, 0))
    }
  }, [controller, store, sync])

  const value: AuthContextValue = {
    ...state,
    store,
    sync,
    login: async () => { await controller?.login() },
    logout: async () => { await controller?.logout() },
    retry: async () => { await controller?.retry() },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

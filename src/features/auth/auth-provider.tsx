import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

import { useAppConfig } from '@/app/config.ts'
import { SupabaseEventApi } from '@/data/supabase/event-api.ts'
import type { EventGateway } from '@/data/supabase/event-api.ts'
import type { RequestAiDiagnosis } from '@/data/supabase/chapter-diagnosis-api.ts'
import type { AiGradingUsage, RequestAiGrade } from '@/data/supabase/subjective-grading-api.ts'
import { SyncEngine } from '@/data/sync/sync-engine.ts'
import type { SyncEngineOptions } from '@/data/sync/sync-engine.ts'

import { AuthController } from './auth-controller.ts'
import type { AuthGateway, AuthSnapshot } from './auth-controller.ts'
import { AuthContext } from './auth-context.ts'
import type { AuthContextValue } from './auth-context.ts'
import { loadAvatar, saveAvatar } from './avatar.ts'
import type { AvatarId } from './avatar.ts'

const unavailable: AuthSnapshot = { status: 'signed_out', userId: null, offline: false, error: 'Supabase 公开 URL 和 publishable key 均完整配置后才能登录' }
const loading: AuthSnapshot = { status: 'loading', userId: null, offline: false, error: null }
const activeSync = new WeakMap<AuthController, SyncEngine>()
const pendingDispose = new WeakMap<AuthController, ReturnType<typeof setTimeout>>()
const pendingStop = new WeakMap<SyncEngine, ReturnType<typeof setTimeout>>()

function subscribeNetwork(listener: () => void) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

const browserOnline = () => navigator.onLine

export interface AuthProviderProps {
  children: ReactNode
  gateway?: AuthGateway
  eventGateway?: EventGateway
  createSyncEngine?: (options: SyncEngineOptions) => SyncEngine
}

type CloudServices = {
  gateway: AuthGateway
  events: EventGateway
  requestAiGrade: RequestAiGrade
  requestAiDiagnosis: RequestAiDiagnosis
  getAiGradingUsage: () => Promise<AiGradingUsage>
}

export function AuthProvider({ children, gateway: suppliedGateway, eventGateway: suppliedEventGateway, createSyncEngine }: AuthProviderProps) {
  const { supabaseUrl, supabasePublishableKey } = useAppConfig()
  const online = useSyncExternalStore(subscribeNetwork, browserOnline)
  const configured = Boolean(supabaseUrl && supabasePublishableKey)
  const [cloud, setCloud] = useState<CloudServices | null>(null)
  const [cloudError, setCloudError] = useState<string | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const gateway = suppliedGateway ?? cloud?.gateway
  const eventGateway = suppliedEventGateway ?? cloud?.events
  const [observed, setObserved] = useState<AuthSnapshot>(loading)
  const [avatarSelection, setAvatarSelection] = useState<{ userId: string; avatar: AvatarId }>()

  useEffect(() => {
    if (!configured || (suppliedGateway && suppliedEventGateway)) return
    let active = true
    void Promise.all([
      import('@/data/supabase/client.ts'),
      import('./supabase-auth-gateway.ts'),
    ]).then(([clientModule, authModule]) => {
      if (!active) return
      const client = clientModule.createSupabaseBrowserClient({ url: supabaseUrl, publishableKey: supabasePublishableKey })
      if (client) setCloud({
        gateway: new authModule.SupabaseAuthGateway(client),
        events: new SupabaseEventApi(client),
        requestAiGrade: async (question, answer) => {
          const { requestSubjectiveGrade } = await import('@/data/supabase/subjective-grading-api.ts')
          return requestSubjectiveGrade(client, question, answer)
        },
        requestAiDiagnosis: async (input) => {
          const { requestChapterDiagnosis } = await import('@/data/supabase/chapter-diagnosis-api.ts')
          return requestChapterDiagnosis(client, input)
        },
        getAiGradingUsage: async () => {
          const { getSubjectiveGradingUsage } = await import('@/data/supabase/subjective-grading-api.ts')
          return getSubjectiveGradingUsage(client)
        },
      })
    }).catch((cause: unknown) => {
      if (!active) return
      console.error('加载云端登录失败', cause)
      setCloudError('暂时无法加载云端登录，请重试。')
    })
    return () => { active = false }
  }, [configured, loadAttempt, suppliedEventGateway, suppliedGateway, supabasePublishableKey, supabaseUrl])

  const controller = useMemo(() => {
    if (!gateway) return null
    const instance = new AuthController({ gateway, onStopSync: async () => { await activeSync.get(instance)?.stop() } })
    return instance
  }, [gateway])
  const state: AuthSnapshot = controller ? observed : cloudError ? { ...loading, status: 'error', error: cloudError } : configured ? loading : unavailable
  const { userId } = state
  const savedAvatar = useMemo(() => loadAvatar(userId), [userId])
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

  const onlineCloud = state.status === 'authenticated' && !state.isAnonymous && !state.offline && online ? cloud : null
  const value: AuthContextValue = {
    ...state,
    store,
    sync,
    requestAiGrade: onlineCloud?.requestAiGrade,
    requestAiDiagnosis: onlineCloud?.requestAiDiagnosis,
    getAiGradingUsage: onlineCloud?.getAiGradingUsage,
    signInWithPassword: controller && gateway?.authenticateWithPassword
      ? (username, password) => controller.authenticateWithPassword('sign-in', username, password) : undefined,
    signUpWithPassword: controller && gateway?.authenticateWithPassword
      ? (username, password) => controller.authenticateWithPassword('sign-up', username, password) : undefined,
    savePassword: controller && gateway?.setPassword && online && !state.offline && !state.isAnonymous
      ? (username, password) => controller.savePassword(username, password) : undefined,
    avatar: avatarSelection?.userId === userId ? avatarSelection.avatar : savedAvatar,
    selectAvatar: (avatar) => {
      if (!userId) return
      saveAvatar(userId, avatar)
      setAvatarSelection({ userId, avatar })
    },
    saveDisplayName: async (name) => {
      if (!controller) throw new Error('请联网登录后保存用户名')
      await controller.saveDisplayName(name)
    },
    login: async () => { await controller?.login() },
    logout: async () => { await controller?.logout() },
    retry: async () => {
      if (controller) await controller.retry()
      else if (cloudError) {
        setCloudError(null)
        setLoadAttempt((previous) => previous + 1)
      }
    },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

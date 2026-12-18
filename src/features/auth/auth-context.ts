import { createContext, useContext } from 'react'

import type { LocalEventStore } from '@/data/local/event-store.ts'
import type { RequestAiDiagnosis } from '@/data/supabase/chapter-diagnosis-api.ts'
import type { AiGradingUsage, RequestAiGrade } from '@/data/supabase/subjective-grading-api.ts'
import type { SyncEngine } from '@/data/sync/sync-engine.ts'

import type { AuthSnapshot } from './auth-controller.ts'
import type { AvatarId } from './avatar.ts'

export interface AuthContextValue extends AuthSnapshot {
  store: LocalEventStore | null
  sync: SyncEngine | null
  avatar: AvatarId
  requestAiGrade?: RequestAiGrade | undefined
  requestAiDiagnosis?: RequestAiDiagnosis | undefined
  getAiGradingUsage?: (() => Promise<AiGradingUsage>) | undefined
  signInWithPassword?: ((username: string, password: string) => Promise<void>) | undefined
  signUpWithPassword?: ((username: string, password: string) => Promise<void>) | undefined
  savePassword?: ((username: string, password: string) => Promise<void>) | undefined
  selectAvatar(avatar: AvatarId): void
  saveDisplayName(value: string): Promise<void>
  login(): Promise<void>
  logout(): Promise<void>
  retry(): Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return value
}

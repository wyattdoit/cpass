import { createContext, useContext } from 'react'

import type { Bank, Manifest, QuestionVersionRecord } from '@/domain/content.ts'
import type { AttemptSubmittedEvent, Plan, PracticePreferences, RubricResult, StudyEvent } from '@/domain/events.ts'
import type { Projection } from '@/domain/projection.ts'
import type { LocalEventStore } from '@/data/local/event-store.ts'
import type { CreateSessionInput, SessionService } from '@/data/local/session-service.ts'
import type { QuestionDownloads } from '@/data/questions/downloads.ts'
import type { QuestionRepository } from '@/data/questions/repository.ts'
import type { RequestAiDiagnosis } from '@/data/supabase/chapter-diagnosis-api.ts'
import type { RequestAiGrade } from '@/data/supabase/subjective-grading-api.ts'

export interface LearningContextValue {
  store: LocalEventStore | null
  repository: QuestionRepository
  downloads: QuestionDownloads
  sessions: SessionService | null
  manifest: Manifest | null
  bank: Bank | null
  events: readonly StudyEvent[]
  projection: Projection | null
  contentLoading: boolean
  dataLoading: boolean
  error: string | null
  loadBank(): Promise<Bank>
  loadRelease(release: string): Promise<Bank>
  refreshContent(): Promise<void>
  refreshData(): Promise<void>
  createSession(input: CreateSessionInput): Promise<string>
  toggleFavorite(record: QuestionVersionRecord): Promise<void>
  submitSelfGrade(attempt: AttemptSubmittedEvent, results: readonly RubricResult[]): Promise<void>
  requestAiGrade?: RequestAiGrade | undefined
  requestAiDiagnosis?: RequestAiDiagnosis | undefined
  savePlan(plan: Plan): Promise<void>
  savePracticePreferences(preferences: PracticePreferences): Promise<void>
}

export const LearningContext = createContext<LearningContextValue | null>(null)

export function useLearning(): LearningContextValue {
  const value = useContext(LearningContext)
  if (!value) throw new Error('useLearning 必须在 LearningProvider 内使用')
  return value
}

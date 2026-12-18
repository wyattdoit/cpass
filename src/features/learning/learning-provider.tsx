import { liveQuery } from 'dexie'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { createEvent } from '@/domain/events.ts'
import type { AttemptSubmittedEvent, Plan, PracticePreferences, RubricResult, StudyEvent } from '@/domain/events.ts'
import type { Bank, Manifest, QuestionVersionRecord } from '@/domain/content.ts'
import type { Projection } from '@/domain/projection.ts'
import { projectEvents } from '@/domain/projection.ts'
import type { LocalEventStore } from '@/data/local/event-store.ts'
import { SessionService } from '@/data/local/session-service.ts'
import type { CreateSessionInput } from '@/data/local/session-service.ts'
import { QuestionDownloads } from '@/data/questions/downloads.ts'
import { QuestionRepository } from '@/data/questions/repository.ts'

import { LearningContext } from './learning-context.ts'
import type { LearningContextValue } from './learning-context.ts'

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface LearningProviderProps {
  children: ReactNode
  store: LocalEventStore | null
  storeLoading?: boolean
  storeError?: string | undefined
  requestAiGrade?: LearningContextValue['requestAiGrade']
  requestAiDiagnosis?: LearningContextValue['requestAiDiagnosis']
}

export function LearningProvider({ children, store, storeLoading = false, storeError, requestAiGrade, requestAiDiagnosis }: LearningProviderProps) {
  const repository = useMemo(() => new QuestionRepository(), [])
  const downloads = useMemo(() => new QuestionDownloads(repository), [repository])
  const sessions = useMemo(() => store ? new SessionService(store) : null, [store])
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [bank, setBank] = useState<Bank | null>(null)
  const [events, setEvents] = useState<readonly StudyEvent[]>([])
  const [projection, setProjection] = useState<Projection | null>(null)
  const [contentLoading, setContentLoading] = useState(true)
  const [dataLoading, setDataLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const revision = useRef(0)

  const refreshData = useCallback(async () => {
    if (!store) {
      setEvents([])
      setProjection(null)
      setDataLoading(false)
      return
    }
    const current = ++revision.current
    setDataLoading(true)
    try {
      const [nextEvents, nextProjection] = await Promise.all([store.getAllEvents(), store.getProjection()])
      if (current !== revision.current) return
      setEvents(nextEvents)
      setProjection(nextProjection ?? (store.localOnly && nextEvents.length === 0 ? await projectEvents([]) : null))
      setError(null)
    } catch (cause) {
      if (current === revision.current) setError(message(cause))
    } finally {
      if (current === revision.current) setDataLoading(false)
    }
  }, [store])

  const loadManifest = useCallback(async (refresh = false) => {
    setContentLoading(true)
    try {
      const next = await repository.getManifest(refresh)
      setManifest(next)
      setBank((previous) => previous?.release === next.release ? previous : null)
      setError(null)
    } catch (cause) {
      setError(message(cause))
      throw cause
    } finally {
      setContentLoading(false)
    }
  }, [repository])

  useEffect(() => {
    const timeout = globalThis.setTimeout(() => { void loadManifest().catch(() => {}) }, 0)
    return () => globalThis.clearTimeout(timeout)
  }, [loadManifest])

  useEffect(() => {
    if (storeLoading) return
    if (!store || store.db.readOnly) {
      const timeout = globalThis.setTimeout(() => { void refreshData() }, 0)
      return () => globalThis.clearTimeout(timeout)
    }
    // Observe committed changes from local writes, downloads and other tabs.
    const subscription = liveQuery(() => Promise.all([
      store.db.events.count(),
      store.db.import_runs.where('[owner_user_id+status]').anyOf(
        [store.ownerUserId, 'running'], [store.ownerUserId, 'interrupted'],
      ).count(),
    ])).subscribe({
      next: () => { void refreshData() },
      error: (cause: unknown) => { setError(message(cause)); setDataLoading(false) },
    })
    return () => { subscription.unsubscribe() }
  }, [refreshData, store, storeLoading])

  const loadBank = useCallback(async (): Promise<Bank> => {
    setContentLoading(true)
    try {
      const current = manifest ?? await repository.getManifest()
      const loaded = await repository.loadBank(current)
      setManifest(current)
      setBank(loaded)
      setError(null)
      return loaded
    } catch (cause) {
      setError(message(cause))
      throw cause
    } finally {
      setContentLoading(false)
    }
  }, [manifest, repository])

  const loadRelease = useCallback((release: string) => repository.loadRelease(release), [repository])
  const createSession = useCallback(async (input: CreateSessionInput) => {
    if (!sessions) throw new Error(storeError ?? '学习空间尚未打开，请稍后再试')
    const event = await sessions.createSession(input)
    return event.aggregate_id
  }, [sessions, storeError])

  const append = useCallback(async (input: Parameters<typeof createEvent>[0]) => {
    if (!store) throw new Error('学习空间尚未打开')
    await store.appendEvents([await createEvent(input)])
  }, [store])

  const toggleFavorite = useCallback(async (record: QuestionVersionRecord) => {
    if (!store) throw new Error('学习空间尚未打开')
    const identity = await store.identity()
    await append({
      user_id: store.ownerUserId,
      event_id: globalThis.crypto.randomUUID(),
      event_type: 'favorite.changed',
      aggregate_id: record.question.id,
      schema_version: 1,
      device_id: identity.device_id,
      client_at: new Date().toISOString(),
      payload: {
        favorite: !(projection?.favorites[record.question.id] ?? false),
        question_version: record.question.version,
        content_hash: record.content_hash,
      },
    })
  }, [append, projection, store])

  const submitSelfGrade = useCallback(async (attempt: AttemptSubmittedEvent, results: readonly RubricResult[]) => {
    if (!store) throw new Error('学习空间尚未打开')
    const identity = await store.identity()
    const selfScore = results.reduce((total, item) => total + item.score, 0)
    await append({
      user_id: store.ownerUserId,
      event_id: globalThis.crypto.randomUUID(),
      event_type: 'attempt.self_graded',
      aggregate_id: attempt.aggregate_id,
      schema_version: 1,
      device_id: identity.device_id,
      client_at: new Date().toISOString(),
      payload: {
        attempt_id: attempt.event_id,
        self_score: selfScore,
        max_score: attempt.payload.max_score,
        rubric_results: [...results],
      },
    })
  }, [append, store])

  const savePlan = useCallback(async (plan: Plan) => {
    if (!store) throw new Error('学习空间尚未打开')
    const identity = await store.identity()
    await append({
      user_id: store.ownerUserId,
      event_id: globalThis.crypto.randomUUID(),
      event_type: 'plan.changed',
      aggregate_id: plan.plan_id,
      schema_version: 1,
      device_id: identity.device_id,
      client_at: new Date().toISOString(),
      payload: plan,
    })
  }, [append, store])

  const savePracticePreferences = useCallback(async (preferences: PracticePreferences) => {
    if (!store) throw new Error('学习空间尚未打开')
    const identity = await store.identity()
    await append({
      user_id: store.ownerUserId,
      event_id: globalThis.crypto.randomUUID(),
      event_type: 'practice_preferences.changed',
      aggregate_id: store.ownerUserId,
      schema_version: 1,
      device_id: identity.device_id,
      client_at: new Date().toISOString(),
      payload: preferences,
    })
  }, [append, store])

  const value: LearningContextValue = {
    store,
    repository,
    downloads,
    sessions,
    manifest,
    bank,
    events,
    projection,
    contentLoading,
    dataLoading: storeLoading || dataLoading,
    error: storeError ?? error,
    loadBank,
    loadRelease,
    refreshContent: async () => { await loadManifest(true) },
    refreshData,
    createSession,
    toggleFavorite,
    submitSelfGrade,
    requestAiGrade,
    requestAiDiagnosis,
    savePlan,
    savePracticePreferences,
  }

  return <LearningContext.Provider value={value}>{children}</LearningContext.Provider>
}

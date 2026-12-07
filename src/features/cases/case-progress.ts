import type { LocalEventStore } from '@/data/local/event-store.ts'
import { createEvent } from '@/domain/events.ts'
import type { CaseProgressSavedEvent, CaseProgressSavedPayload, StudyEvent } from '@/domain/events.ts'
import { compareBusinessOrder } from '@/domain/projection.ts'
import type { CaseStep, StudyCase } from './case-content.ts'

export const caseExercises = ['guided', 'transfer', 'revisit'] as const
export const exerciseLabels = { guided: '引导案例', transfer: '换情境练习', revisit: '回访练习' } as const
export type CaseExerciseId = (typeof caseExercises)[number]

export function answerIsCorrect(step: CaseStep, answer: readonly string[]) {
  return answer.length === step.correct.length && step.correct.every((id) => answer.includes(id))
}

export function caseRuns(events: readonly StudyEvent[], studyCase: StudyCase): CaseProgressSavedEvent[] {
  const runs = new Map<string, CaseProgressSavedEvent>()

  for (const event of events) {
    if (event.event_type !== 'case.progress_saved' || event.aggregate_id !== studyCase.id) continue
    const { case_version, run_id, exercise, answers } = event.payload
    if (case_version !== studyCase.version) continue
    const steps = studyCase.exercises[caseExercises.indexOf(exercise)]!.steps
    if (answers.some((answer, index) => answer.some((id) => !steps[index]?.options.some((option) => option.id === id)))) continue

    const key = exercise + ':' + run_id
    const prior = runs.get(key)
    const stepDifference = answers.length - (prior?.payload.answers.length ?? 0)
    if (!prior || stepDifference > 0 || (stepDifference === 0 && compareBusinessOrder(event, prior) > 0)) runs.set(key, event)
  }

  return [...runs.values()].sort((left, right) => compareBusinessOrder(right, left))
}

export async function saveCaseProgress(store: LocalEventStore, caseId: string, payload: CaseProgressSavedPayload) {
  const identity = await store.identity()
  const event = await createEvent({
    user_id: store.ownerUserId,
    event_id: globalThis.crypto.randomUUID(),
    event_type: 'case.progress_saved',
    aggregate_id: caseId,
    schema_version: 1,
    device_id: identity.device_id,
    client_at: new Date().toISOString(),
    payload,
  })
  if (event.event_type !== 'case.progress_saved') throw new Error('Cannot save case progress')
  const result = await store.appendEvents([event])
  if (result.conflicts.length > 0) throw new Error('Case progress event conflict')
  return event
}

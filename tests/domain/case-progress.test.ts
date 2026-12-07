import { createEvent } from '@/domain/events.ts'
import type { CaseProgressSavedPayload } from '@/domain/events.ts'
import { studyCases } from '@/features/cases/case-content.ts'
import { caseRuns } from '@/features/cases/case-progress.ts'
import { ids } from './fixtures.ts'

it('keeps complete snapshots and separate runs regardless of sync order', async () => {
  const studyCase = studyCases[0]!
  const [facts, judgement] = studyCase.exercises[1].steps
  const completedRun = crypto.randomUUID()
  const otherRun = crypto.randomUUID()
  const firstAnswer = [...facts.correct]
  const make = (runId: string, answers: CaseProgressSavedPayload['answers'], time: string, caseVersion = studyCase.version) => createEvent({
    event_type: 'case.progress_saved',
    event_id: crypto.randomUUID(),
    aggregate_id: studyCase.id,
    device_id: ids.device,
    user_id: ids.user,
    client_at: '2026-12-07T00:00:' + time + '.000Z',
    schema_version: 1,
    payload: { exercise: 'transfer', run_id: runId, case_version: caseVersion, answers },
  })

  const complete = await make(completedRun, [firstAnswer, [judgement.correct[0]!]], '01')
  const laterPartial = await make(completedRun, [[facts.options[0]!.id]], '02')
  const otherPartial = await make(otherRun, [firstAnswer], '03')
  const unknownChoices = await make(otherRun, [['unknown_choice']], '04')
  const otherVersion = await make(otherRun, [firstAnswer], '05', studyCase.version + 1)
  const events = [otherVersion, unknownChoices, laterPartial, otherPartial, complete]

  expect(caseRuns(events, studyCase)).toEqual([otherPartial, complete])
  expect(caseRuns(events.toReversed(), studyCase)).toEqual([otherPartial, complete])
})

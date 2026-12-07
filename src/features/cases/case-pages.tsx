import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import type { CaseProgressSavedEvent, CaseProgressSavedPayload } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { QuestionCollectionHeader } from '@/features/learning/question-collection-layout.tsx'
import { REVENUE_CHAPTER_ID, studyCases } from './case-content.ts'
import type { CaseExercise, CaseStep, StudyCase } from './case-content.ts'
import { answerIsCorrect, caseExercises, caseRuns, exerciseLabels, saveCaseProgress } from './case-progress.ts'
import type { CaseExerciseId } from './case-progress.ts'

const stepLabels = ['找关键事实', '作出判断'] as const
const modelLabels = ['关键事实', '适用规则', '结论'] as const
const bankPath = '/bank?subject=accounting&chapter=' + REVENUE_CHAPTER_ID

const caseVersionsBySlug = new Map<string, StudyCase[]>()
for (const studyCase of studyCases) {
  const versions = caseVersionsBySlug.get(studyCase.slug) ?? []
  versions.push(studyCase)
  caseVersionsBySlug.set(studyCase.slug, versions)
}
for (const versions of caseVersionsBySlug.values()) versions.sort((a, b) => b.version - a.version)

function casePath(studyCase: StudyCase, exercise?: CaseExerciseId, runId?: string) {
  const params = new URLSearchParams()
  if (exercise) params.set('exercise', exercise)
  if (runId) params.set('run', runId)
  if (caseVersionsBySlug.get(studyCase.slug)?.[0]?.version !== studyCase.version) params.set('version', String(studyCase.version))
  return '/cases/' + studyCase.slug + (params.size ? '?' + params.toString() : '')
}

function nextExercise(studyCase: StudyCase, runs: readonly CaseProgressSavedEvent[]) {
  const latest = runs[0]
  if (!latest) return casePath(studyCase, 'guided')
  const { exercise, answers, run_id } = latest.payload
  if (answers.length === 1) return casePath(studyCase, exercise, run_id)
  const next = caseExercises[caseExercises.indexOf(exercise) + 1]
  return next ? casePath(studyCase, next) : casePath(studyCase, exercise, run_id)
}

function resultLabel(exercise: CaseExercise, answers: CaseProgressSavedPayload['answers']) {
  if (answers.length === 1) return '已答第 1 步'
  const facts = answerIsCorrect(exercise.steps[0], answers[0])
  const judgement = answerIsCorrect(exercise.steps[1], answers[1])
  if (facts && judgement) return '两步均答对'
  if (!facts && !judgement) return '两步均需复习'
  return facts ? '判断依据需复习' : '找关键事实需复习'
}

function CaseHistory({ studyCase, runs }: { studyCase: StudyCase; runs: readonly CaseProgressSavedEvent[] }) {
  if (!runs.length) return null
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-violet-950">作答记录{caseVersionsBySlug.get(studyCase.slug)!.length > 1 ? ' · 第 ' + studyCase.version + ' 版' : ''}</summary>
      <ul className="grid gap-1">
        {runs.map(({ payload, event_id, client_at }) => (
          <li key={event_id}>
            <Link className="inline-flex min-h-11 items-center text-sm text-violet-800 underline" to={casePath(studyCase, payload.exercise, payload.run_id)}>
              {exerciseLabels[payload.exercise]} · {resultLabel(studyCase.exercises[caseExercises.indexOf(payload.exercise)]!, payload.answers)} · {new Date(client_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  )
}

function CaseListItem({ versions }: { versions: readonly StudyCase[] }) {
  const { events } = useLearning()
  const studyCase = versions[0]!
  const runs = caseRuns(events, studyCase)
  const latestTest = runs.find(({ payload }) => payload.exercise !== 'guided' && payload.answers.length === 2)
  const latest = runs[0]?.payload
  return (
    <Card className="flex gap-2 flex-col">
      <h2 className="text-xl font-bold text-violet-950">{studyCase.title}</h2>
      <p className="text-slate-700">{studyCase.description}</p>
      {latest && (
        <p className="text-sm text-slate-700">上次进度 · {exerciseLabels[latest.exercise]} · {latest.answers.length === 1 ? '待作出判断' : '已完成'}</p>
      )}
      {latestTest && <p className="text-sm text-slate-700">最近验证 · {exerciseLabels[latestTest.payload.exercise]} · {resultLabel(studyCase.exercises[caseExercises.indexOf(latestTest.payload.exercise)]!, latestTest.payload.answers)}</p>}
      <div className="pt-2">
        <Button asChild><Link to={nextExercise(studyCase, runs)} aria-label={(runs.length ? '继续' : '开始') + studyCase.title}>{runs.length ? '继续学习' : '开始案例'}</Link></Button>
      </div>
      <CaseHistory studyCase={studyCase} runs={runs} />
      {versions.slice(1).map((version) => <CaseHistory key={version.version} studyCase={version} runs={caseRuns(events, version)} />)}
    </Card>
  )
}

export function CaseListPage() {
  return (
    <div className="grid gap-6">
      <QuestionCollectionHeader title="实务案例" description="会计 · 收入确认。先像在工作中一样找事实，再用 CPA 的答题方式写依据。" actions={<Button asChild variant="secondary"><Link to="/practice">章节练习</Link></Button>} />
      <div className="grid gap-4 lg:grid-cols-3">
        {[...caseVersionsBySlug.values()].map((versions) => <CaseListItem key={versions[0]!.id} versions={versions} />)}
      </div>
    </div>
  )
}

function Feedback({ step, selected, index }: { step: CaseStep; selected: readonly string[]; index: number }) {
  const correct = answerIsCorrect(step, selected)
  const result = index === 0 ? (correct ? '关键事实选对了' : '找关键事实需复习') : (correct ? '判断正确' : '判断依据需复习')
  return (
    <section className="grid gap-2">
      <h3 className="font-bold text-violet-950">{result}</h3>
      <ul className="grid gap-2">
        {step.options.map((option) => (
          <li className="rounded-xl bg-violet-50/70 p-3 text-sm text-slate-800" key={option.id}>
            <p className="font-semibold">{option.text}</p>
            <p className="my-1 text-violet-900">{selected.includes(option.id) ? '你已选' : '你未选'} · {step.correct.includes(option.id) ? '应选' : '不应选'}</p>
            <p>{option.explanation}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function AnswerForm({ step, index, disabled, onSubmit }: {
  step: CaseStep
  index: number
  disabled: boolean
  onSubmit: (selected: string[]) => Promise<void>
}) {
  const name = useId()
  const [selected, setSelected] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const active = useRef(false)

  return (
    <form onSubmit={async (event) => {
      event.preventDefault()
      if (active.current || disabled || !selected.length) return
      active.current = true
      setSaving(true)
      setFailed(false)
      try {
        await onSubmit(selected)
      } catch {
        setFailed(true)
      } finally {
        active.current = false
        setSaving(false)
      }
    }}>
      <fieldset className="grid gap-2" disabled={saving || disabled}>
        <legend className="mb-3 text-lg font-bold text-violet-950">{step.prompt}</legend>
        <p className="text-sm text-slate-700">{index === 0 ? '可多选' : '请选择一个判断'}</p>
        {step.options.map((option) => (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 p-3 text-slate-800 has-checked:border-violet-500 has-checked:bg-violet-50" key={option.id}>
            <input className="size-4 shrink-0 accent-violet-800" type={index === 0 ? 'checkbox' : 'radio'} name={name} checked={selected.includes(option.id)} onChange={(event) => {
              if (index === 1) setSelected([option.id])
              else if (event.target.checked) setSelected((current) => [...current, option.id])
              else setSelected((current) => current.filter((id) => id !== option.id))
            }} />
            {option.text}
          </label>
        ))}
      </fieldset>
      {failed && <p className="mt-3 text-sm text-red-700" role="alert">保存失败。你选的答案仍在，请重试。</p>}
      <Button className="mt-4" type="submit" disabled={saving || disabled || !selected.length}>{saving ? '正在保存…' : '提交本步'}</Button>
    </form>
  )
}

function CaseExerciseView({ studyCase, exerciseId, runId }: { studyCase: StudyCase; exerciseId: CaseExerciseId; runId: string | null }) {
  const { store, events, error, dataLoading } = useLearning()
  const [local, setLocal] = useState<CaseProgressSavedEvent[]>([])
  const heading = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef<number | null>(null)
  const exercise = studyCase.exercises[caseExercises.indexOf(exerciseId)]!
  const runs = useMemo(() => caseRuns([...events, ...local], studyCase).filter((event) => event.payload.exercise === exerciseId), [events, exerciseId, local, studyCase])
  const progress = runId ? runs.find(({ payload }) => payload.run_id === runId) : runs[0]
  const answers = progress?.payload.answers
  const stepIndex = answers?.length ?? 0
  const complete = stepIndex === 2
  const step = complete ? undefined : exercise.steps[stepIndex]

  useEffect(() => {
    if (previousStep.current !== null && previousStep.current !== stepIndex) heading.current?.focus()
    previousStep.current = stepIndex
  }, [stepIndex])

  async function submit(selected: string[]) {
    if (!store || !step || (runId && !progress)) throw new Error('Case progress is unavailable')
    const payload: CaseProgressSavedPayload = {
      case_version: studyCase.version,
      run_id: progress?.payload.run_id ?? globalThis.crypto.randomUUID(),
      exercise: exerciseId,
      answers: answers ? [answers[0], [selected[0]!]] : [selected],
    }
    const saved = await saveCaseProgress(store, studyCase.id, payload)
    setLocal((previous) => [...previous, saved])
  }

  if (dataLoading && !progress && !events.length) return <Loading label="正在读取案例进度" />
  if (runId && !progress) return <Empty title="暂时找不到这次作答" description="如果在另一台设备作答，请登录同一账号并等待同步。" action={<Button asChild><Link to="/cases">返回实务案例</Link></Button>} />

  return (
    <>
      <Card>
        <h2 className="mb-3 text-xl font-bold text-violet-950">{exercise.title}</h2>
        <ul className="grid gap-2 border-l-2 border-violet-300 pl-4">
          {exercise.facts.map((fact) => <li className="text-sm leading-6 text-slate-800" key={fact}>{fact}</li>)}
        </ul>
      </Card>
      <Card className="grid gap-4">
        <h2 ref={heading} tabIndex={-1} className="text-xl font-bold text-violet-950">
          {complete ? '本次结果' : '第 ' + (stepIndex + 1) + ' 步 · ' + stepLabels[stepIndex]}
        </h2>
        {complete && answers && resultLabel(exercise, answers) === '两步均答对' && <p className="font-semibold text-violet-900">两步均答对</p>}
        {answers && (complete || exerciseId === 'guided') && <Feedback step={exercise.steps[0]} selected={answers[0]} index={0} />}
        {answers?.length === 2 && <Feedback step={exercise.steps[1]} selected={answers[1]} index={1} />}
        {step && <AnswerForm key={(progress?.payload.run_id ?? 'new') + ':' + stepIndex} step={step} index={stepIndex} disabled={!store} onSubmit={submit} />}
        {!store && error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        {complete && (
          <section className="grid gap-2 rounded-xl border border-violet-200 p-4">
            <h3 className="text-lg font-bold text-violet-950">考场答题范文</h3>
            <dl className="grid gap-2 text-slate-800">
              {exercise.modelAnswer.map((text, index) => (
                <div key={modelLabels[index]}>
                  <dt className="font-semibold text-violet-950">{modelLabels[index]}</dt>
                  <dd className="mt-1 text-sm leading-6">{text}</dd>
                </div>
              ))}
            </dl>
            <a className="inline-flex min-h-11 w-fit items-center text-sm text-violet-800 underline" href={studyCase.source.href} target="_blank" rel="noreferrer">{studyCase.source.label}</a>
          </section>
        )}
        {complete && (
          <div className="flex flex-wrap gap-2">
            {exerciseId === 'guided' && <Button asChild><Link to={casePath(studyCase, 'transfer')}>开始换情境练习</Link></Button>}
            {exerciseId === 'transfer' && <Button asChild><Link to={casePath(studyCase, 'revisit')}>再测一道</Link></Button>}
            <Button asChild variant="secondary"><Link to={bankPath}>练本章题目</Link></Button>
          </div>
        )}
      </Card>
    </>
  )
}

export function CaseDetailPage() {
  const { caseId } = useParams()
  const [search] = useSearchParams()
  const versions = caseVersionsBySlug.get(caseId ?? '')
  const version = search.get('version')
  const studyCase = version ? versions?.find((item) => String(item.version) === version) : versions?.[0]
  const exerciseId = caseExercises.find((item) => item === search.get('exercise')) ?? 'guided'
  const runId = search.get('run')
  if (!studyCase) return <Empty title="案例不存在" description="请从案例列表选择可用的练习。" action={<Button asChild><Link to="/cases">返回实务案例</Link></Button>} />

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      <QuestionCollectionHeader title={studyCase.title} description={exerciseLabels[exerciseId]} actions={<Button asChild variant="secondary"><Link to="/cases">返回实务案例</Link></Button>} />
      <CaseExerciseView key={[studyCase.id, studyCase.version, exerciseId, runId].join(':')} studyCase={studyCase} exerciseId={exerciseId} runId={runId} />
    </div>
  )
}

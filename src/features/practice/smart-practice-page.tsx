import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import type { QuestionVersionRecord } from '@/domain/content.ts'
import { SUBJECT_IDS } from '@/domain/primitives.ts'
import type { Projection } from '@/domain/projection.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { sessionDefinitions, shuffled } from '@/features/learning/question-utils.ts'
import { useCurrentBank } from '@/features/learning/use-current-bank.ts'

const groups = [
  { id: 'review', label: '错题 / 未掌握' },
  { id: 'new', label: '未做过' },
  { id: 'mastered', label: '已掌握' },
  { id: 'pending', label: '待自评' },
] as const

function groupQuestions(records: readonly QuestionVersionRecord[], questions: Projection['questions'] | undefined) {
  const buckets: Record<(typeof groups)[number]['id'], QuestionVersionRecord[]> = { review: [], new: [], mastered: [], pending: [] }
  for (const record of records) {
    const progress = questions?.[record.question.id]
    if (!progress) buckets.new.push(record)
    else if (progress.status === 'pending_self_grading') buckets.pending.push(record)
    else if (progress.mastery === 'unmastered') buckets.review.push(record)
    else buckets.mastered.push(record)
  }
  return groups.map(({ id, label }) => ({ id, label, records: buckets[id] }))
}

function allocateQuestions(groups: ReturnType<typeof groupQuestions>, limit: number) {
  let remaining = limit
  return groups.map((group) => {
    const size = Math.min(group.records.length, remaining)
    remaining -= size
    return { ...group, size }
  })
}

export function SmartPracticePage() {
  const { bank, loading, error: loadError } = useCurrentBank()
  const { projection, createSession, dataLoading, sessions, error: workspaceError } = useLearning()
  const navigate = useNavigate()
  const [search, setSearch] = useSearchParams()
  const subject = SUBJECT_IDS.find((id) => id === search.get('subject')) ?? bank?.subjects[0]?.id
  const [count, setCount] = useState(5)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string>()

  const grouped = useMemo(() => groupQuestions(
    bank?.questions.filter(({ question }) => question.subject_id === subject) ?? [],
    projection?.questions,
  ), [bank, projection, subject])

  if (loading) return <Loading label="正在加载并校验题库" />
  if (loadError) return <Empty title="题库加载失败" description={loadError} />
  if (!bank) return <Empty title="暂无题库" description="请稍后重试。" />

  const selection = allocateQuestions(grouped, count)
  const total = selection.reduce((sum, { size }) => sum + size, 0)

  async function start() {
    if (!bank || !subject || !sessions || dataLoading || starting || total === 0) return
    setStarting(true)
    setStartError(undefined)
    try {
      const records = selection.flatMap(({ records, size }) => size ? shuffled(records).slice(0, size) : [])
      const sessionId = await createSession({ mode: 'practice', bank_release: bank.release, subject_id: subject, questions: sessionDefinitions(records) })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setStartError(cause instanceof Error ? cause.message : '暂时无法开始练习，请重试。')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-violet-950">智能练习</h1>
        <p className="mt-2 max-w-xl leading-7 text-slate-600">根据你的答题记录组卷。先复习没掌握的题，再做新题。记录越多，选题越贴合你的进度。</p>
      </header>
      <Card aria-labelledby="practice-settings-title">
        <h2 id="practice-settings-title" className="mb-3 text-lg font-bold text-violet-950">设置本次练习</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-semibold text-slate-800">科目
            <select className="glass-input min-h-11 rounded-xl border px-3" value={subject ?? ''} disabled={starting} onChange={(event) => {
              setStartError(undefined)
              setSearch({ subject: event.target.value }, { replace: true })
            }}>
              {bank.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold text-slate-800">最多选几题
            <select className="glass-input min-h-11 rounded-xl border px-3" value={count} disabled={starting} onChange={(event) => setCount(Number(event.target.value))}>
              {[1, 3, 5, 10, 20].map((size) => <option key={size} value={size}>{size} 题</option>)}
            </select>
          </label>
        </div>
        {dataLoading ? <p role="status" className="mt-4 text-sm text-slate-600">正在读取答题记录…</p> : (
          <section aria-labelledby="practice-preview-title" className="glass-well mt-6 rounded-xl p-4" aria-live="polite">
            <h3 id="practice-preview-title" className="font-semibold text-violet-950">本次选题 · {total} 题</h3>
            <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {selection.map(({ id, label, size }) => (
                <div key={id} className="flex flex-col-reverse gap-1">
                  <dt className="text-sm text-slate-600">{label}</dt>
                  <dd className="text-xl font-semibold tabular-nums text-violet-950">{size}</dd>
                </div>
              ))}
            </dl>
            {total === 0 && <p className="mt-3 text-sm text-slate-600">该科目暂无可用题目，请选择其他科目。</p>}
          </section>
        )}
        {(startError || (!sessions && workspaceError)) && <p role="alert" className="mt-4 text-sm text-red-700">{startError ?? workspaceError}</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          <Button onClick={() => void start()} disabled={dataLoading || !sessions || starting || total === 0}>
            {starting ? '正在组卷…' : '开始智能练习'}
          </Button>
          <Button asChild variant="ghost"><Link to={subject ? `/bank?subject=${subject}` : '/bank'}>去题库手动选题</Link></Button>
        </div>
      </Card>
    </div>
  )
}

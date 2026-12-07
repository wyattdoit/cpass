import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import type { QuestionType } from '@/domain/content.ts'
import { QUESTION_TYPES, SUBJECT_IDS } from '@/domain/primitives.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { QuestionCollectionHeader, QuestionFilterCard } from '@/features/learning/question-collection-layout.tsx'
import { QUESTION_TYPE_LABELS, sessionDefinitions } from '@/features/learning/question-utils.ts'
import { useCurrentBank } from '@/features/learning/use-current-bank.ts'
import { filterPracticeQuestions, pickRandomQuestions } from './practice-selection.ts'

const filterOption = 'flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white/70 px-3 text-sm text-slate-700 has-checked:border-violet-500 has-checked:bg-violet-50 has-checked:text-violet-950'

export function SmartPracticePage() {
  const { bank, loading, error: loadError } = useCurrentBank()
  const { createSession, dataLoading, sessions, projection, error: workspaceError } = useLearning()
  const navigate = useNavigate()
  const [search, setSearch] = useSearchParams()
  const preferences = projection?.practicePreferences
  const preferredSubject = preferences && bank?.subjects.some((item) => item.id === preferences.default_subject_id) ? preferences.default_subject_id : bank?.subjects[0]?.id
  const subject = SUBJECT_IDS.find((id) => id === search.get('subject')) ?? preferredSubject
  const [chapter, setChapter] = useState('all')
  const [sources, setSources] = useState<string[]>([])
  const [types, setTypes] = useState<QuestionType[]>([...QUESTION_TYPES])
  const [countChoice, setCountChoice] = useState<number | null>(null)
  const count = countChoice ?? preferences?.default_question_count ?? 20
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string>()

  const chapters = useMemo(() => bank?.chapters.filter((item) => item.subject_id === subject).toSorted((a, b) => a.order - b.order) ?? [], [bank, subject])
  const chapterPool = useMemo(() => subject ? filterPracticeQuestions(bank?.questions ?? [], {
    subjectId: subject, chapterId: chapter, sources: [], types: QUESTION_TYPES,
  }) : [], [bank, chapter, subject])
  const availableSources = useMemo(() => [...new Set(chapterPool.map(({ question }) => question.source.label))].sort((a, b) => a.localeCompare(b, 'zh-CN')), [chapterPool])
  const filteredRecords = useMemo(() => subject ? filterPracticeQuestions(bank?.questions ?? [], {
    subjectId: subject, chapterId: chapter, sources, types,
  }) : [], [bank, chapter, subject, sources, types])

  if (loading || dataLoading) return <Loading label={dataLoading ? '正在读取练习偏好…' : '正在加载并校验题库'} />
  if (loadError) return <Empty title="题库加载失败" description={loadError} />
  if (!bank) return <Empty title="暂无题库" description="请稍后重试。" />

  const total = Math.min(count, filteredRecords.length)

  function changeSubject(value: string) {
    setChapter('all')
    setSources([])
    setStartError(undefined)
    setSearch({ subject: value }, { replace: true })
  }

  function changeChapter(value: string) {
    setChapter(value)
    setSources([])
    setStartError(undefined)
  }

  function toggleSource(value: string) {
    setSources((current) => current.includes(value) ? current.filter((source) => source !== value) : [...current, value])
    setStartError(undefined)
  }

  function toggleType(value: QuestionType) {
    setTypes((current) => current.includes(value) ? current.filter((type) => type !== value) : [...current, value])
    setStartError(undefined)
  }

  async function start() {
    if (!bank || !subject || !sessions || dataLoading || starting || total === 0) return
    setStarting(true)
    setStartError(undefined)
    try {
      const records = pickRandomQuestions(filteredRecords, total)
      const sessionId = await createSession({ mode: 'practice', bank_release: bank.release, subject_id: subject, questions: sessionDefinitions(records) })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setStartError(cause instanceof Error ? cause.message : '暂时无法开始练习，请重试。')
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="grid gap-6">
      <QuestionCollectionHeader
        title="章节练习"
        description="按科目、章节、来源和题型筛选，再从符合条件的题目中随机抽题。"
        actions={(
          <>
            <Button asChild><Link to="/cases">实务案例</Link></Button>
            <Button asChild variant="secondary"><Link to={subject ? `/bank?subject=${subject}` : '/bank'}>去题库手动选题</Link></Button>
          </>
        )}
      />
      <QuestionFilterCard
        fieldsId="practice-filter-fields"
        resultCount={filteredRecords.length}
        actions={(
          <>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button aria-busy={starting} onClick={() => void start()} disabled={dataLoading || !sessions || starting || total === 0}>
                {starting ? '正在组卷…' : '开始随机练习'}
              </Button>
            </div>
            {(startError || (!sessions && workspaceError)) && <p role="alert" className="mt-3 text-sm text-red-700">{startError ?? workspaceError}</p>}
          </>
        )}
      >
        <label className="grid gap-2 text-sm font-semibold">科目
          <select className="glass-input min-h-11 rounded-xl border px-3" value={subject ?? ''} disabled={starting} onChange={(event) => changeSubject(event.target.value)}>
            {bank.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-2 text-sm font-semibold lg:col-span-2">章节
          <select className="glass-input min-h-11 w-full rounded-xl border px-3" value={chapter} disabled={starting} onChange={(event) => changeChapter(event.target.value)}>
            <option value="all">全部章节</option>
            {chapters.map((item) => <option key={item.id} value={item.id}>第 {item.order} 章 · {item.title}</option>)}
          </select>
        </label>
        <label className="grid gap-2 text-sm font-semibold">随机抽题数量
          <select className="glass-input min-h-11 rounded-xl border px-3" value={count} disabled={starting} onChange={(event) => setCountChoice(Number(event.target.value))}>
            {[20, 50, 100, 200].map((size) => <option key={size} value={size}>{size} 题</option>)}
          </select>
        </label>
        <fieldset className="min-w-0 lg:col-span-3" disabled={starting}>
          <legend className="text-sm font-semibold text-slate-800">题型（至少选择一项）</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {QUESTION_TYPES.map((type) => (
              <label key={type} className={filterOption}>
                <input type="checkbox" checked={types.includes(type)} onChange={() => toggleType(type)} />{QUESTION_TYPE_LABELS[type]}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0 sm:col-span-2 lg:col-span-4" disabled={starting}>
          <legend className="text-sm font-semibold text-slate-800">来源（可多选，匹配任一来源）</legend>
          {availableSources.length > 0 ? (
            <div className="mt-2 flex max-h-44 flex-wrap gap-2 overflow-y-auto p-1">
              {availableSources.map((source) => (
                <label key={source} className={`${filterOption} min-w-0 break-words`}>
                  <input type="checkbox" checked={sources.includes(source)} onChange={() => toggleSource(source)} />{source}
                </label>
              ))}
            </div>
          ) : <p className="mt-2 text-sm text-slate-600">当前章节暂无来源。</p>}
        </fieldset>
      </QuestionFilterCard>
      {dataLoading ? <p role="status" className="text-sm text-slate-600">正在准备工作区…</p> : (
        <section aria-labelledby="practice-preview-title" className="glass-list-item rounded-2xl p-4 sm:p-5" aria-live="polite">
          <h2 id="practice-preview-title" className="text-lg font-bold text-violet-950">本次随机抽取 · {total} 题</h2>
          <p className="mt-1 text-sm text-slate-600">当前共有 {filteredRecords.length} 道符合条件的题目。</p>
          <dl className="mt-3 grid max-w-md grid-cols-3 gap-4">
            {QUESTION_TYPES.map((type) => (
              <div key={type} className="flex flex-col-reverse gap-1">
                <dt className="text-sm text-slate-600">{QUESTION_TYPE_LABELS[type]}</dt>
                <dd className="text-xl font-semibold tabular-nums text-violet-950">{filteredRecords.filter(({ question }) => question.type === type).length}</dd>
              </div>
            ))}
          </dl>
          {types.length === 0 && <p className="mt-3 text-sm text-slate-600">请至少选择一种题型。</p>}
          {types.length > 0 && total === 0 && <p className="mt-3 text-sm text-slate-600">没有符合当前条件的题目，请调整章节、来源或题型。</p>}
        </section>
      )}
    </div>
  )
}

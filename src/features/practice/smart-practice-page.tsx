import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import type { QuestionType, QuestionVersionRecord } from '@/domain/content.ts'
import { MAX_SESSION_QUESTIONS, QUESTION_TYPES, SUBJECT_IDS } from '@/domain/primitives.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { QuestionCollectionHeader, QuestionFilterCard } from '@/features/learning/question-collection-layout.tsx'
import { formatPercent, QUESTION_TYPE_LABELS, sessionDefinitions } from '@/features/learning/question-utils.ts'
import { useCurrentBank } from '@/features/learning/use-current-bank.ts'
import { chapterDiagnostics } from './chapter-diagnostics.ts'
import { ChapterPanel, WeakChapters } from './chapter-report.tsx'
import { chapterProgress, practicedQuestionIds } from './practice-progress.ts'
import { filterPracticeQuestions, pickPracticeQuestions } from './practice-selection.ts'

const filterOption = 'flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white/70 px-3 text-sm text-slate-700 has-checked:border-violet-500 has-checked:bg-violet-50 has-checked:text-violet-950'
const noQuestions: readonly QuestionVersionRecord[] = []

function ChapterProgress({ completed, total }: { completed: number; total: number }) {
  if (!total) return <p className="text-xs text-slate-600">暂无题目</p>

  const percentage = formatPercent(completed / total)
  const badge = completed ? 'bg-violet-700 text-white' : 'bg-slate-100 text-slate-600'
  return (
    <div className="grid gap-1 md:flex md:items-center md:gap-4">
      <p className="flex items-center justify-between gap-2 text-xs whitespace-nowrap text-slate-600 tabular-nums sm:text-sm md:w-52">
        <span>
          已完成 <strong className={`text-sm font-bold sm:text-base ${completed ? 'text-violet-800' : ''}`}>{completed}</strong> / {total} 题{' '}
        </span>
        <span className={`w-13 rounded-full py-1 text-center font-bold sm:w-14 ${badge}`}>{percentage}</span>
      </p>
      <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-slate-300/70 md:h-1.5 md:max-w-48 md:flex-1">
        <div className="h-full rounded-full bg-violet-600" style={{ width: percentage }} />
      </div>
    </div>
  )
}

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
  const defaultCount = preferences?.default_question_count ?? 20
  const chapterCount = Math.min(defaultCount, MAX_SESSION_QUESTIONS)
  const count = countChoice ?? defaultCount
  const [starting, setStarting] = useState<string | null>(null)
  const [startError, setStartError] = useState<{ entry: string; message: string }>()
  const customFilters = useRef<HTMLDivElement>(null)

  const chapters = useMemo(() => bank?.chapters.filter((item) => item.subject_id === subject).toSorted((a, b) => a.order - b.order) ?? [], [bank, subject])
  const subjectQuestions = useMemo(() => subject ? filterPracticeQuestions(bank?.questions ?? [], {
    subjectId: subject, chapterId: 'all', sources: [], types: QUESTION_TYPES,
  }) : noQuestions, [bank, subject])
  const questionsByChapter = useMemo(() => {
    const groups = new Map<string, QuestionVersionRecord[]>()
    for (const record of subjectQuestions) {
      const chapterId = record.question.chapter_id
      const group = groups.get(chapterId)
      if (group) group.push(record)
      else groups.set(chapterId, [record])
    }
    return groups
  }, [subjectQuestions])
  const chapterPool = chapter === 'all' ? subjectQuestions : questionsByChapter.get(chapter) ?? noQuestions
  const availableSources = useMemo(() => [...new Set(chapterPool.map(({ question }) => question.source.label))].sort((a, b) => a.localeCompare(b, 'zh-CN')), [chapterPool])
  const filteredRecords = useMemo(() => subject ? filterPracticeQuestions(chapterPool, {
    subjectId: subject, chapterId: chapter, sources, types,
  }) : [], [chapterPool, chapter, subject, sources, types])
  const practiced = useMemo(() => practicedQuestionIds(projection), [projection])
  const reports = useMemo(() => chapterDiagnostics(subjectQuestions, projection), [subjectQuestions, projection])
  const diagnosis = search.get('diagnosis')
  const chapterTotals = useMemo(() => chapterProgress(subjectQuestions.map(({ question }) => question), practiced), [subjectQuestions, practiced])

  if (loading || dataLoading) return <Loading label={dataLoading ? '正在读取练习偏好…' : '正在加载并校验题库'} />
  if (loadError) return <Empty title="题库加载失败" description={loadError} />
  if (!bank) return <Empty title="暂无题库" description="请稍后重试。" />

  const total = Math.min(count, filteredRecords.length, MAX_SESSION_QUESTIONS)
  const startDisabled = !sessions || starting !== null

  function changeSubject(value: string) {
    setChapter('all')
    setSources([])
    setStartError(undefined)
    setSearch({ subject: value }, { replace: true })
  }

  function showDiagnosis(id: string | null) {
    if (!subject) return
    if (id && id === diagnosis) {
      const panel = document.getElementById(`diagnosis-${id}`)
      panel?.focus({ preventScroll: true })
      panel?.scrollIntoView({ block: 'start' })
      return
    }
    setStartError(undefined)
    setSearch(id ? { subject, diagnosis: id } : { subject }, { replace: true })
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

  function start(entry: string, pool: readonly QuestionVersionRecord[], limit: number) {
    return startSelected(entry, pickPracticeQuestions(pool, limit, practiced, 'random-selection'))
  }

  async function startSelected(entry: string, records: readonly QuestionVersionRecord[]) {
    if (!bank || !subject || startDisabled || records.length === 0) return
    setStarting(entry)
    setStartError(undefined)
    try {
      const sessionId = await createSession({ mode: 'practice', bank_release: bank.release, subject_id: subject, questions: sessionDefinitions(records), preserve_question_order: true })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setStartError({ entry, message: cause instanceof Error ? cause.message : '暂时无法开始练习，请重试。' })
    } finally {
      setStarting(null)
    }
  }

  return (
    <div className="grid gap-6">
      <QuestionCollectionHeader
        title="章节练习"
        description="选择一章直接开练，也可以按题型和来源自定义组卷。"
        actions={(
          <>
            <Button asChild variant="secondary"><Link to="/review?type=spaced">间隔复习</Link></Button>
            <Button asChild><Link to="/cases">实务案例</Link></Button>
            <Button asChild variant="secondary"><Link to={subject ? `/bank?subject=${subject}` : '/bank'}>去题库手动选题</Link></Button>
          </>
        )}
      />
      {!sessions && workspaceError && <p role="alert" className="text-sm text-red-700">{workspaceError}</p>}
      <section aria-labelledby="chapter-practice-title" className="grid min-w-0 gap-3">
        <h2 id="chapter-practice-title" className="text-xl font-bold text-violet-950">按章练习</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid w-44 max-w-full gap-2 text-sm font-semibold">科目
            <select className="glass-input min-h-11 rounded-xl border px-3" value={subject ?? ''} disabled={starting !== null} onChange={(event) => changeSubject(event.target.value)}>
              {bank.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <Button variant="secondary" onClick={() => {
            customFilters.current?.focus({ preventScroll: true })
            customFilters.current?.scrollIntoView({ block: 'start' })
          }}>自定义组卷</Button>
        </div>
        <p className="text-sm text-slate-600">每章最多抽取 {chapterCount} 题，优先练习未做题。</p>
        <WeakChapters chapters={chapters} reports={reports} onOpen={showDiagnosis} />
        {chapters.length === 0 ? <p className="text-sm text-slate-600">本科目暂无章节。</p> : (
          <ul role="list" className="divide-y divide-slate-200">
            {chapters.map((item) => {
              const pool = questionsByChapter.get(item.id) ?? noQuestions
              const report = reports.get(item.id)
              const expanded = diagnosis === item.id
              const { completed, total } = chapterTotals.get(item.id) ?? { completed: 0, total: 0 }
              return (
                <li key={item.id} className="py-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="grid min-w-0 flex-1 items-center gap-x-4 gap-y-1 md:grid-cols-[36%_1fr]">
                      <h3 className="min-w-0 text-sm font-semibold wrap-anywhere text-violet-950">{item.title}</h3>
                      <ChapterProgress completed={completed} total={total} />
                    </div>
                    {pool.length > 0 && (
                      <div className="flex shrink-0 flex-col items-stretch gap-1 sm:flex-row sm:items-center sm:gap-2">
                        <Button
                          variant="ghost"
                          className="px-3"
                          aria-label={`章节诊断 ${item.title}`}
                          aria-expanded={expanded}
                          aria-controls={expanded ? `diagnosis-${item.id}` : undefined}
                          disabled={starting !== null}
                          onClick={() => showDiagnosis(expanded ? null : item.id)}
                        >
                          {expanded ? '收起' : '诊断'}<span aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
                        </Button>
                        <Button
                          variant="secondary"
                          className="shrink-0 px-3 whitespace-nowrap"
                          aria-label={`开始练习 ${item.title}`}
                          aria-busy={starting === item.id}
                          disabled={startDisabled}
                          onClick={() => void start(item.id, pool, chapterCount)}
                        >
                          {starting === item.id ? '正在组卷…' : '开始练习'}
                        </Button>
                      </div>
                    )}
                  </div>
                  {expanded && report && <ChapterPanel
                    subject={bank.subjects.find(entry => entry.id === item.subject_id)?.name ?? item.subject_id}
                    chapter={item}
                    report={report}
                    records={pool}
                    practiced={practiced}
                    disabled={startDisabled}
                    onStart={records => void startSelected(item.id, records)}
                  />}
                  {startError?.entry === item.id && <p role="alert" className="mt-2 text-sm text-red-700">{startError.message}</p>}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <div ref={customFilters} tabIndex={-1} className="scroll-mt-32">
        <QuestionFilterCard
          fieldsId="practice-filter-fields"
          resultCount={filteredRecords.length}
          actions={(
            <>
              <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button aria-busy={starting === 'custom'} onClick={() => void start('custom', filteredRecords, total)} disabled={startDisabled || total === 0}>
                  {starting === 'custom' ? '正在组卷…' : '开始随机练习'}
                </Button>
              {count > MAX_SESSION_QUESTIONS && <p className="text-sm text-slate-600">单场练习最多 {MAX_SESSION_QUESTIONS} 题。</p>}
              </div>
              {startError?.entry === 'custom' && <p role="alert" className="mt-3 text-sm text-red-700">{startError.message}</p>}
            </>
          )}
        >
          <label className="grid min-w-0 gap-2 text-sm font-semibold lg:col-span-3">章节
            <select className="glass-input min-h-11 w-full rounded-xl border px-3" value={chapter} disabled={starting !== null} onChange={(event) => changeChapter(event.target.value)}>
              <option value="all">全部章节</option>
              {chapters.map((item) => <option key={item.id} value={item.id}>第 {item.order} 章 · {item.title}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">随机抽题数量
            <select className="glass-input min-h-11 rounded-xl border px-3" value={count} disabled={starting !== null} onChange={(event) => setCountChoice(Number(event.target.value))}>
              {[20, 50, 100, 200].map((size) => <option key={size} value={size}>{size} 题</option>)}
            </select>
          </label>
          <fieldset className="min-w-0 sm:col-span-2 lg:col-span-4" disabled={starting !== null}>
            <legend className="text-sm font-semibold text-slate-800">题型（至少选择一项）</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {QUESTION_TYPES.map((type) => (
                <label key={type} className={filterOption}>
                  <input type="checkbox" checked={types.includes(type)} onChange={() => toggleType(type)} />{QUESTION_TYPE_LABELS[type]}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="min-w-0 sm:col-span-2 lg:col-span-4" disabled={starting !== null}>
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
      </div>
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

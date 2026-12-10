import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Input } from '@/components/ui/Input.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import type { Question, QuestionType, SubjectId } from '@/domain/content.ts'
import { MAX_SESSION_QUESTIONS, SUBJECT_IDS } from '@/domain/primitives.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { OfflineBankDownload } from '@/features/learning/offline-bank-download.tsx'
import { QuestionCollectionHeader, QuestionFilterCard } from '@/features/learning/question-collection-layout.tsx'
import { useCurrentBank } from '@/features/learning/use-current-bank.ts'
import { QUESTION_TYPE_LABELS, sessionDefinitions, shuffled } from '@/features/learning/question-utils.ts'
import { practicedQuestionIds } from '@/features/practice/practice-progress.ts'
import { pickPracticeQuestions } from '@/features/practice/practice-selection.ts'

const PAGE_SIZE = 20
const STATUSES = ['all', 'unseen', 'incorrect', 'correct', 'pending', 'favorite'] as const

type Status = (typeof STATUSES)[number]

function questionYears(question: Question): string[] {
  const years = new Set<string>()
  if (question.source.year !== undefined) years.add(String(question.source.year))
  if (question.source.exam_year !== undefined) years.add(String(question.source.exam_year))
  for (const tag of question.tags) {
    const year = tag.trim().match(/^([1-9]\d{3})\s*年?$/)?.[1]
    if (year) years.add(year)
  }
  return [...years]
}

export function BankPage() {
  const { bank, loading, error: loadError } = useCurrentBank()
  const { projection, createSession, toggleFavorite, dataLoading } = useLearning()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const initialSubject = searchParams.get('subject')
  const requestedStatus = searchParams.get('status')
  const initialStatus = STATUSES.find((item) => item === requestedStatus) ?? 'all'
  const [subject, setSubject] = useState<SubjectId | 'all'>(initialSubject === 'all' ? 'all' : SUBJECT_IDS.find((id) => id === initialSubject) ?? 'accounting')
  const [requestedChapter, setChapter] = useState(() => searchParams.get('chapter') ?? 'all')
  const chapter = bank?.chapters.some((item) => item.id === requestedChapter && (subject === 'all' || item.subject_id === subject)) ? requestedChapter : 'all'
  const [type, setType] = useState<QuestionType | 'all'>('all')
  const [difficulty, setDifficulty] = useState('all')
  const [status, setStatus] = useState<Status>(initialStatus)
  const [source, setSource] = useState('all')
  const [year, setYear] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [count, setCount] = useState(10)
  const [random, setRandom] = useState(false)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const practiced = useMemo(() => practicedQuestionIds(projection), [projection])

  const { yearsByQuestion, availableYears, sourceLabels, orderedRecords } = useMemo(() => {
    const yearsByQuestion = new Map(bank?.questions.map(({ question }) => [question.id, questionYears(question)]))
    const availableYears = [...new Set([...yearsByQuestion.values()].flat())].sort((a, b) => Number(b) - Number(a))
    const sourceLabels = [...new Set(bank?.questions.map(({ question }) => question.source.label))].sort()
    const chapterOrder = new Map(bank?.chapters.map((chapter) => [chapter.id, chapter.order]))
    const orderedRecords = bank?.questions.toSorted(({ question: a }, { question: b }) =>
      SUBJECT_IDS.indexOf(a.subject_id) - SUBJECT_IDS.indexOf(b.subject_id)
      || (chapterOrder.get(a.chapter_id) ?? 0) - (chapterOrder.get(b.chapter_id) ?? 0)
      || a.source.label.localeCompare(b.source.label, 'zh-CN')
      || (a.source.question_number ?? '').localeCompare(b.source.question_number ?? '', 'zh-CN', { numeric: true }),
    ) ?? []
    return { yearsByQuestion, availableYears, sourceLabels, orderedRecords }
  }, [bank])

  const records = useMemo(() => {
    if (!bank) return []
    const query = keyword.trim().toLocaleLowerCase()
    return orderedRecords.filter((record) => {
      const question = record.question
      const state = projection?.questions[question.id]
      const years = yearsByQuestion.get(question.id) ?? []
      const terms = bank.subjects.find((item) => item.id === question.subject_id)?.terms.filter((term) => question.term_ids.includes(term.id)) ?? []
      const searchable = [
        question.stem,
        question.source.label,
        question.source.question_number ?? '',
        ...question.tags,
        ...years.map((value) => `${value}年`),
        ...terms.flatMap((term) => [term.zh, term.en, term.abbr ?? '']),
      ].join(' ').toLocaleLowerCase()
      return (subject === 'all' || question.subject_id === subject)
        && (chapter === 'all' || question.chapter_id === chapter)
        && (type === 'all' || question.type === type)
        && (difficulty === 'all' || question.difficulty === Number(difficulty))
        && (source === 'all' || question.source.label === source)
        && (year === 'all' || years.includes(year))
        && (!query || searchable.includes(query))
        && (status === 'all'
          || (status === 'unseen' && !practiced.has(question.id))
          || (status === 'incorrect' && state?.mastery === 'unmastered')
          || (status === 'correct' && state?.mastery === 'mastered')
          || (status === 'pending' && state?.status === 'pending_self_grading')
          || (status === 'favorite' && projection?.favorites[question.id]))
    })
  }, [bank, chapter, difficulty, keyword, orderedRecords, practiced, projection, source, status, subject, type, year, yearsByQuestion])

  if (loading) return <Loading label="正在加载并校验题库" />
  if (loadError) return <Empty title="题库加载失败" description={loadError} />
  if (!bank) return <Empty title="暂无题库" description="请稍后重试。" />

  const chapters = bank.chapters.filter((item) => subject === 'all' || item.subject_id === subject).sort((a, b) => a.order - b.order)
  const selectedRecords = orderedRecords.filter((record) => selected.has(record.question.id))
  const pageCount = Math.max(1, Math.ceil(records.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pageRecords = records.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const changePage = (next: number) => {
    setPage(next)
    const results = document.getElementById('bank-results')
    results?.focus()
  }
  const questionCount = Math.max(1, Math.min(MAX_SESSION_QUESTIONS, Math.floor(count) || 1))
  // A session belongs to one subject, including when the list spans all six.
  const automaticSubject = subject === 'all'
    ? (records.find(({ question }) => !practiced.has(question.id)) ?? records[0])?.question.subject_id
    : subject
  const automaticPool = subject === 'all' ? records.filter(({ question }) => question.subject_id === automaticSubject) : records

  const resetFilters = () => {
    setSubject(initialSubject === 'all' ? 'all' : SUBJECT_IDS.find((id) => id === initialSubject) ?? 'accounting')
    setPage(1)
    setChapter('all')
    setType('all')
    setDifficulty('all')
    setStatus('all')
    setSource('all')
    setYear('all')
    setKeyword('')
    setCount(10)
    setRandom(false)
  }

  const start = async () => {
    setError(null)
    const automatic = selectedRecords.length === 0
    const candidates = automatic
      ? pickPracticeQuestions(automaticPool, questionCount, practiced, random ? 'random-order' : 'sequential')
      : random ? shuffled(selectedRecords) : selectedRecords
    if (candidates.length === 0) {
      setError('没有可练习的题目，请调整筛选条件。')
      return
    }
    const subjects = new Set(candidates.map((record) => record.question.subject_id))
    const subjectId = candidates[0]?.question.subject_id
    if (subjects.size !== 1 || !subjectId) {
      setError('一场练习只能包含同一科目，请先选择具体科目。')
      return
    }
    setBusy(true)
    try {
      const sessionId = await createSession({ mode: 'practice', bank_release: bank.release, subject_id: subjectId, questions: sessionDefinitions(candidates), preserve_question_order: automatic })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-6">
      <QuestionCollectionHeader
        title="题库"
        description="按章节、题型、年份、掌握状态或中英文术语筛选。勾选题目后可按选定范围组卷。"
        actions={(
          <>
            <Button asChild variant="secondary"><Link to={subject === 'all' ? '/practice' : `/practice?subject=${subject}`}>章节练习</Link></Button>
            <OfflineBankDownload compact />
          </>
        )}
      />
      <QuestionFilterCard
        fieldsId="bank-filter-fields"
        resultCount={records.length}
        actions={(
          <>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button aria-busy={busy} disabled={busy || dataLoading || (automaticPool.length === 0 && selected.size === 0)} onClick={() => void start()}>{busy ? '正在创建…' : selected.size > 0 ? `练习已选 ${selected.size} 题` : `开始 ${Math.min(automaticPool.length, questionCount)} 题练习`}</Button>
              <Button variant="secondary" disabled={records.length === 0} onClick={() => setSelected(new Set(records.slice(0, MAX_SESSION_QUESTIONS).map((record) => record.question.id)))}>{records.length > MAX_SESSION_QUESTIONS ? `选择前 ${MAX_SESSION_QUESTIONS} 题` : '选择当前筛选结果'}</Button>
              <Button variant="ghost" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>清空选择</Button>
              <Button variant="ghost" onClick={resetFilters}>重置筛选</Button>
              <span className="hidden text-sm text-slate-600 md:inline">当前结果 {records.length} 题</span>
            </div>
            {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
          </>
        )}
      >
          <label className="grid gap-2 text-sm font-semibold">科目
            <select className="glass-input min-h-11 rounded-xl border px-3" value={subject} onChange={(event) => { setSubject(event.target.value as SubjectId | 'all'); setChapter('all'); setPage(1) }}>
              <option value="all">全部科目</option>
              {bank.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">章节
            <select className="glass-input min-h-11 rounded-xl border px-3" value={chapter} onChange={(event) => { setChapter(event.target.value); setPage(1) }}>
              <option value="all">全部章节</option>
              {chapters.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">题型
            <select className="glass-input min-h-11 rounded-xl border px-3" value={type} onChange={(event) => { setType(event.target.value as QuestionType | 'all'); setPage(1) }}>
              <option value="all">全部题型</option>
              {Object.entries(QUESTION_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">难度
            <select className="glass-input min-h-11 rounded-xl border px-3" value={difficulty} onChange={(event) => { setDifficulty(event.target.value); setPage(1) }}>
              <option value="all">全部难度</option>
              {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} 级</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">作答状态
            <select className="glass-input min-h-11 rounded-xl border px-3" value={status} onChange={(event) => { setStatus(event.target.value as Status); setPage(1) }}>
              <option value="all">全部状态</option><option value="unseen">未做</option><option value="incorrect">未掌握/错题</option><option value="correct">已掌握</option><option value="pending">待自评</option><option value="favorite">已收藏</option>
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">来源
            <select className="glass-input min-h-11 rounded-xl border px-3" value={source} onChange={(event) => { setSource(event.target.value); setPage(1) }}>
              <option value="all">全部来源</option>
              {sourceLabels.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">年份
            <select className="glass-input min-h-11 rounded-xl border px-3" value={year} disabled={availableYears.length === 0} onChange={(event) => { setYear(event.target.value); setPage(1) }}>
              <option value="all">{availableYears.length === 0 ? '暂无年份标签' : '全部年份'}</option>
              {availableYears.map((value) => <option key={value} value={value}>{value}年</option>)}
            </select>
          </label>
          <Input id="bank-count" label="题目数量" type="number" min={1} max={MAX_SESSION_QUESTIONS} value={count} onChange={(event) => setCount(Number(event.target.value))} />
          <label className="flex min-h-11 items-end gap-2 pb-2 text-sm font-semibold"><input type="checkbox" className="size-5" checked={random} onChange={(event) => setRandom(event.target.checked)} />随机顺序</label>
          <div className="sm:col-span-2 lg:col-span-4"><Input id="bank-keyword" label="关键词或中英文术语" value={keyword} onChange={(event) => { setKeyword(event.target.value); setPage(1) }} placeholder="例如：固定资产、Fixed Assets" /></div>
      </QuestionFilterCard>
      <h2 id="bank-results" tabIndex={-1} className="sr-only">题目列表</h2>
      {records.length === 0 ? <Empty title="没有匹配题目" description="请减少筛选条件或更换关键词。" /> : pageRecords.map((record) => {
        const question = record.question
        const state = projection?.questions[question.id]
        return (
          <article key={question.id} className="glass-list-item rounded-2xl p-3 sm:p-5">
            <div className="flex items-start gap-3">
              <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                className="size-5 shrink-0"
                aria-label={`选择题目：${question.stem.slice(0, 30)}`}
                checked={selected.has(question.id)}
                disabled={selected.size >= MAX_SESSION_QUESTIONS && !selected.has(question.id)}
                onChange={() => setSelected((previous) => {
                  const next = new Set(previous)
                  if (next.has(question.id)) next.delete(question.id)
                  else next.add(question.id)
                  return next
                })}
              />
              </label>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap gap-2">
                  <Badge variant="info">{QUESTION_TYPE_LABELS[question.type]}</Badge>
                  <Badge>{question.max_score} 分</Badge>
                  {yearsByQuestion.get(question.id)?.map((value) => <Badge key={value}>{value}年</Badge>)}
                  {question.tags.includes('做新变') && <Badge>做新变</Badge>}
                  {state && <Badge variant={state.mastery === 'mastered' ? 'success' : 'warning'}>{state.status === 'pending_self_grading' ? '待自评' : state.mastery === 'mastered' ? '已掌握' : '未掌握'}</Badge>}
                </div>
                <MarkdownContent className="mt-3">{question.stem}</MarkdownContent>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate-600">
                  <span>{bank.subjects.find((item) => item.id === question.subject_id)?.name}</span>
                  <span>{bank.chapters.find((item) => item.id === question.chapter_id)?.title}</span>
                  <span>{question.source.label}{question.source.question_number && <> · {question.source.question_number}</>}</span>
                  <Button variant="ghost" disabled={dataLoading} aria-pressed={projection?.favorites[question.id] ?? false} onClick={() => { void toggleFavorite(record).catch((cause) => setError(String(cause))) }}>{projection?.favorites[question.id] ? '取消收藏' : '收藏'}</Button>
                </div>
              </div>
            </div>
          </article>
        )
      })}
      {pageCount > 1 && (
        <nav aria-label="题库分页" className="flex flex-wrap items-center justify-center gap-3">
          <Button variant="secondary" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}>上一页</Button>
          <span role="status" className="text-sm text-slate-700">第 {currentPage} / {pageCount} 页</span>
          <Button variant="secondary" disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}>下一页</Button>
        </nav>
      )}
    </div>
  )
}

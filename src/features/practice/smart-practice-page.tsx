import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import type { QuestionType } from '@/domain/content.ts'
import { QUESTION_TYPES, SUBJECT_IDS } from '@/domain/primitives.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { sessionDefinitions } from '@/features/learning/question-utils.ts'
import { useCurrentBank } from '@/features/learning/use-current-bank.ts'
import { filterPracticeQuestions, pickRandomQuestions } from './practice-selection.ts'

const questionTypes: { id: QuestionType; label: string }[] = [
  { id: 'single_choice', label: '单选题' },
  { id: 'multiple_choice', label: '多选题' },
  { id: 'subjective', label: '主观题' },
]

export function SmartPracticePage() {
  const { bank, loading, error: loadError } = useCurrentBank()
  const { createSession, dataLoading, sessions, error: workspaceError } = useLearning()
  const navigate = useNavigate()
  const [search, setSearch] = useSearchParams()
  const subject = SUBJECT_IDS.find((id) => id === search.get('subject')) ?? bank?.subjects[0]?.id
  const [chapter, setChapter] = useState('all')
  const [tags, setTags] = useState<string[]>([])
  const [types, setTypes] = useState<QuestionType[]>([...QUESTION_TYPES])
  const [count, setCount] = useState(5)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string>()

  const chapters = useMemo(() => bank?.chapters.filter((item) => item.subject_id === subject).toSorted((a, b) => a.order - b.order) ?? [], [bank, subject])
  const chapterPool = useMemo(() => subject ? filterPracticeQuestions(bank?.questions ?? [], {
    subjectId: subject, chapterId: chapter, tags: [], types: QUESTION_TYPES,
  }) : [], [bank, chapter, subject])
  const availableTags = useMemo(() => [...new Set(chapterPool.flatMap(({ question }) => question.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN')), [chapterPool])
  const filteredRecords = useMemo(() => subject ? filterPracticeQuestions(bank?.questions ?? [], {
    subjectId: subject, chapterId: chapter, tags, types,
  }) : [], [bank, chapter, subject, tags, types])

  if (loading) return <Loading label="正在加载并校验题库" />
  if (loadError) return <Empty title="题库加载失败" description={loadError} />
  if (!bank) return <Empty title="暂无题库" description="请稍后重试。" />

  const total = Math.min(count, filteredRecords.length)

  function changeSubject(value: string) {
    setChapter('all')
    setTags([])
    setStartError(undefined)
    setSearch({ subject: value }, { replace: true })
  }

  function changeChapter(value: string) {
    setChapter(value)
    setTags([])
    setStartError(undefined)
  }

  function toggleTag(value: string) {
    setTags((current) => current.includes(value) ? current.filter((tag) => tag !== value) : [...current, value])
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
    <div className="mx-auto grid max-w-3xl gap-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-violet-950">章节练习</h1>
        <p className="mt-2 max-w-xl leading-7 text-slate-600">先选科目和章节，再按标签与题型筛选。系统会从符合条件的题目中随机抽题，单选、多选和主观题可自由组合。</p>
      </header>
      <Card aria-labelledby="practice-settings-title">
        <h2 id="practice-settings-title" className="mb-3 text-lg font-bold text-violet-950">设置本次练习</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="grid gap-2 text-sm font-semibold text-slate-800">科目
            <select className="glass-input min-h-11 rounded-xl border px-3" value={subject ?? ''} disabled={starting} onChange={(event) => changeSubject(event.target.value)}>
              {bank.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold text-slate-800">章节
            <select className="glass-input min-h-11 rounded-xl border px-3" value={chapter} disabled={starting} onChange={(event) => changeChapter(event.target.value)}>
              <option value="all">全部章节</option>
              {chapters.map((item) => <option key={item.id} value={item.id}>第 {item.order} 章 · {item.title}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold text-slate-800">随机抽题数量
            <select className="glass-input min-h-11 rounded-xl border px-3" value={count} disabled={starting} onChange={(event) => setCount(Number(event.target.value))}>
              {[1, 3, 5, 10, 20].map((size) => <option key={size} value={size}>{size} 题</option>)}
            </select>
          </label>
        </div>
        <fieldset className="mt-6" disabled={starting}>
          <legend className="text-sm font-semibold text-slate-800">题型（至少选择一项）</legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {questionTypes.map(({ id, label }) => (
              <label key={id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white/70 px-3 text-sm text-slate-700 has-checked:border-violet-500 has-checked:bg-violet-50 has-checked:text-violet-950">
                <input type="checkbox" checked={types.includes(id)} onChange={() => toggleType(id)} />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="mt-6" disabled={starting}>
          <legend className="text-sm font-semibold text-slate-800">标签（可多选，匹配任一标签）</legend>
          {availableTags.length > 0 ? (
            <div className="mt-3 flex max-h-44 flex-wrap gap-2 overflow-y-auto pr-1">
              {availableTags.map((tag) => (
                <label key={tag} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white/70 px-3 text-sm text-slate-700 has-checked:border-violet-500 has-checked:bg-violet-50 has-checked:text-violet-950">
                  <input type="checkbox" checked={tags.includes(tag)} onChange={() => toggleTag(tag)} />{tag}
                </label>
              ))}
            </div>
          ) : <p className="mt-3 text-sm text-slate-600">当前章节暂无标签。</p>}
        </fieldset>
        {dataLoading ? <p role="status" className="mt-4 text-sm text-slate-600">正在准备工作区…</p> : (
          <section aria-labelledby="practice-preview-title" className="glass-well mt-6 rounded-xl p-4" aria-live="polite">
            <h3 id="practice-preview-title" className="font-semibold text-violet-950">本次随机抽取 · {total} 题</h3>
            <p className="mt-1 text-sm text-slate-600">当前共有 {filteredRecords.length} 道符合条件的题目。</p>
            <dl className="mt-3 grid grid-cols-3 gap-4">
              {questionTypes.map(({ id, label }) => (
                <div key={id} className="flex flex-col-reverse gap-1">
                  <dt className="text-sm text-slate-600">{label}</dt>
                  <dd className="text-xl font-semibold tabular-nums text-violet-950">{filteredRecords.filter(({ question }) => question.type === id).length}</dd>
                </div>
              ))}
            </dl>
            {types.length === 0 && <p className="mt-3 text-sm text-slate-600">请至少选择一种题型。</p>}
            {types.length > 0 && total === 0 && <p className="mt-3 text-sm text-slate-600">没有符合当前条件的题目，请调整章节、标签或题型。</p>}
          </section>
        )}
        {(startError || (!sessions && workspaceError)) && <p role="alert" className="mt-4 text-sm text-red-700">{startError ?? workspaceError}</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          <Button onClick={() => void start()} disabled={dataLoading || !sessions || starting || total === 0}>
            {starting ? '正在组卷…' : '开始随机练习'}
          </Button>
          <Button asChild variant="ghost"><Link to={subject ? `/bank?subject=${subject}` : '/bank'}>去题库手动选题</Link></Button>
        </div>
      </Card>
    </div>
  )
}

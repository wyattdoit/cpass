import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import type { QuestionVersionRecord } from '@/domain/content.ts'
import { gradeAttempt } from '@/domain/grading.ts'
import { compareBusinessOrder } from '@/domain/projection.ts'
import type { Projection } from '@/domain/projection.ts'
import type { AttemptSubmittedEvent } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { useCurrentBank } from '@/features/learning/use-current-bank.ts'
import { formatPercent, sessionDefinitions } from '@/features/learning/question-utils.ts'
import { SelfGradeForm } from '@/features/practice/self-grade-form.tsx'
import { SpacedReviewPanel } from './spaced-review-panel.tsx'

const tabs = [{ id: 'wrong', label: '个人错题集' }, { id: 'spaced', label: '间隔复习' }, { id: 'favorites', label: '收藏' }, { id: 'pending', label: '待自评' }, { id: 'history', label: '历史记录' }] as const

type ReviewTab = (typeof tabs)[number]['id']

function collectWrongQuestions(questions: readonly QuestionVersionRecord[], projection: Projection | null) {
  const outstanding = new Set(Object.entries(projection?.questions ?? {})
    .filter(([, value]) => value.mastery === 'unmastered' && value.status !== 'pending_self_grading')
    .map(([id]) => id))
  const records = new Map(questions.map((record) => [record.question.id, record]))
  const lastWrong = new Map<string, AttemptSubmittedEvent>()
  for (const attempt of projection?.effectiveAttempts ?? []) {
    const id = attempt.aggregate_id
    const { payload } = attempt
    const record = records.get(id)
    let correct = payload.correct
    if (record && record.content_hash === payload.content_hash && record.question.version === payload.question_version
      && record.question.type !== 'subjective' && payload.answer) {
      correct = gradeAttempt({ ...payload, answer: payload.answer }, { answer: record.question.answer }).correct
      if (projection?.questions[id]?.latest_attempt_id === attempt.event_id && correct === false) outstanding.add(id)
    }
    const selfGrade = projection?.latestSelfGrades[attempt.event_id]?.payload
    const wrong = correct === false || (selfGrade && selfGrade.self_score < selfGrade.max_score)
    const previous = lastWrong.get(id)
    if (wrong && (!previous || compareBusinessOrder(attempt, previous) > 0)) lastWrong.set(id, attempt)
  }
  return { outstanding, lastWrong }
}

export function ReviewPage() {
  const [parameters, setParameters] = useSearchParams()
  const selected = tabs.some((tab) => tab.id === parameters.get('type')) ? parameters.get('type') as ReviewTab : 'wrong'
  const { bank, loading, error: loadError } = useCurrentBank()
  const { projection, createSession, toggleFavorite, dataLoading } = useLearning()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [includeMastered, setIncludeMastered] = useState(false)
  const { outstanding, lastWrong } = useMemo(() => collectWrongQuestions(bank?.questions ?? [], projection), [bank, projection])

  if (loading || (dataLoading && !projection)) return <Loading label="正在加载复盘记录" />
  if (loadError) return <Empty title="复盘加载失败" description={loadError} />
  if (!bank) return <Empty title="暂无复盘数据" description="题库不可用。" />

  const attempts = projection?.effectiveAttempts ?? []
  const pendingAttempts = attempts.filter((attempt) => attempt.payload.question_type === 'subjective' && !projection?.latestSelfGrades[attempt.event_id])
  const wrongIds = includeMastered ? new Set([...outstanding, ...lastWrong.keys()]) : outstanding
  const ids = selected === 'wrong'
    ? wrongIds
    : Object.entries(projection?.favorites ?? {}).filter(([, value]) => value).map(([id]) => id)
  const selectedIds = new Set(ids)
  const records = bank.questions.filter((record) => selectedIds.has(record.question.id))
  const availableIds = new Set(records.map(({ question }) => question.id))
  const archivedWrong = selected === 'wrong' ? [...wrongIds].filter((id) => !availableIds.has(id)) : []

  const batchSubject = records[0]?.question.subject_id
  const batchRecords = records.filter((record) => record.question.subject_id === batchSubject).slice(0, 20)
  const batchSubjectName = bank.subjects.find((subject) => subject.id === batchSubject)?.name

  const practiceRecords = async (selectedRecords: readonly QuestionVersionRecord[]) => {
    const subjectId = selectedRecords[0]?.question.subject_id
    if (!subjectId || selectedRecords.length === 0) return
    setError(null)
    setStarting(true)
    try {
      const sessionId = await createSession({ mode: 'practice', bank_release: bank.release, subject_id: subjectId, questions: sessionDefinitions(selectedRecords), preserve_question_order: selected === 'spaced' })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setStarting(false)
    }
  }

  const practice = (record: QuestionVersionRecord) => practiceRecords([record])

  return (
    <div className="grid gap-6">
      <h1 className="text-3xl font-bold text-violet-950">{selected === 'wrong' ? '个人错题集' : '学习复盘'}</h1>
      <div role="group" aria-label="复盘类型" className="flex flex-wrap gap-2">{tabs.map((tab) => <Button key={tab.id} aria-pressed={selected === tab.id} variant={selected === tab.id ? 'primary' : 'secondary'} onClick={() => setParameters({ type: tab.id })}>{tab.label}{tab.id === 'pending' ? ` ${pendingAttempts.length}` : tab.id === 'wrong' ? ` ${wrongIds.size}` : ''}</Button>)}</div>
      {selected === 'spaced' && <SpacedReviewPanel bank={bank} starting={starting} onStart={records => void practiceRecords(records)} />}
      {selected === 'wrong' && lastWrong.size > 0 && (
        <label className="flex min-h-11 w-fit items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="size-4" checked={includeMastered} onChange={(event) => setIncludeMastered(event.target.checked)} />
          包含已掌握的错题
        </label>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {(selected === 'wrong' || selected === 'favorites') && records.length > 1 && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">每次练习同一科目，最多 20 题。本次为{batchSubjectName} {batchRecords.length} 题。</p>
          <Button aria-busy={starting} disabled={starting} onClick={() => void practiceRecords(batchRecords)}>{starting ? '正在创建…' : selected === 'wrong' ? '批量重练错题' : '批量练习收藏'}</Button>
        </Card>
      )}
      {(selected === 'wrong' || selected === 'favorites') && (records.length + archivedWrong.length === 0 ? <Empty title={selected === 'wrong' ? '暂无错题' : '暂无收藏'} description={selected === 'wrong' ? '完成练习后，未掌握的题目会自动出现在这里。' : '在题库或答题页收藏题目后会显示在这里。'} /> : records.map((record) => (
        <Card key={record.question.id}>
          <div className="flex flex-wrap gap-2"><Badge variant="info">{bank.subjects.find((item) => item.id === record.question.subject_id)?.name}</Badge><Badge>{!outstanding.has(record.question.id) && projection?.questions[record.question.id]?.mastery === 'mastered' ? '已掌握' : '未掌握'}</Badge></div>
          <MarkdownContent className="mt-4">{record.question.stem}</MarkdownContent>
          <div className="mt-4 flex flex-wrap gap-3"><Button aria-busy={starting} disabled={starting} onClick={() => void practice(record)}>{starting ? '正在创建…' : '再练此题'}</Button><Button variant="secondary" aria-pressed={projection?.favorites[record.question.id] ?? false} onClick={() => { void toggleFavorite(record).catch((cause) => setError(String(cause))) }}>{projection?.favorites[record.question.id] ? '取消收藏' : '收藏'}</Button></div>
        </Card>
      )))}
      {archivedWrong.map((id) => {
        const sessionId = lastWrong.get(id)?.payload.session_id
        return (
          <Card key={id} title="历史错题">
            <p className="text-sm text-slate-600">当前题库已下架这道题。</p>
            {sessionId && <Button asChild variant="secondary" className="mt-3"><Link to={`/session/${sessionId}`}>查看原会话</Link></Button>}
          </Card>
        )
      })}
      {selected === 'pending' && (pendingAttempts.length === 0 ? <Empty title="没有待自评答案" description="主观题提交后可在这里按评分点自评。" /> : pendingAttempts.map((attempt) => {
        const record = bank.questions.find((item) => item.question.id === attempt.aggregate_id)
        if (!record || record.question.type !== 'subjective') return <Card key={attempt.event_id} title="历史题目"><p>当前题库未包含此版本，请从原会话查看。</p>{attempt.payload.session_id && <Button asChild className="mt-3"><Link to={`/session/${attempt.payload.session_id}`}>打开原会话</Link></Button>}</Card>
        return <Card key={attempt.event_id} title={bank.chapters.find((chapter) => chapter.id === record.question.chapter_id)?.title ?? '待自评题目'}><MarkdownContent>{record.question.stem}</MarkdownContent><p className="glass-well my-4 whitespace-pre-wrap rounded-xl p-4">{attempt.payload.answer && 'text' in attempt.payload.answer ? attempt.payload.answer.text : ''}</p><div className="my-4"><h4 className="font-semibold">参考答案</h4><MarkdownContent>{record.question.reference_answer}</MarkdownContent></div><SelfGradeForm attempt={attempt} question={record.question} existing={null} /></Card>
      }))}
      {selected === 'history' && (attempts.length === 0 ? <Empty title="暂无作答历史" description="完成练习或考试后会显示记录。" /> : attempts.map((attempt) => {
        const grade = projection?.latestSelfGrades[attempt.event_id]
        return <Card key={attempt.event_id}><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold">{bank.subjects.find((item) => item.id === attempt.payload.subject_id)?.name} · {attempt.payload.question_type === 'subjective' ? '主观题' : '客观题'}</p><p className="mt-1 text-sm text-slate-600">{attempt.client_at.slice(0, 16).replace('T', ' ')} · {attempt.payload.mode === 'exam' ? '考试' : '练习'}</p></div><Badge variant={attempt.payload.correct === false ? 'warning' : 'info'}>{attempt.payload.question_type === 'subjective' ? grade ? `自评 ${formatPercent(grade.payload.self_score / grade.payload.max_score)}` : '待自评' : attempt.payload.correct ? '正确' : '错误'}</Badge></div>{attempt.payload.session_id && <Button asChild variant="secondary" className="mt-3"><Link to={`/session/${attempt.payload.session_id}`}>查看原会话</Link></Button>}</Card>
      }))}
    </div>
  )
}

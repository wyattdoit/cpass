import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import type { Bank } from '@/domain/content.ts'
import type { SessionFinalizedEvent } from '@/domain/events.ts'
import { memoryStage, sessionReviews } from '@/domain/spaced-review.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { QUESTION_TYPE_LABELS, sessionDefinitions, shuffled } from '@/features/learning/question-utils.ts'
import { chapterDiagnostics, trainingFeedback, trainingPool } from './chapter-diagnostics.ts'
import { practicedQuestionIds } from './practice-progress.ts'

export function TrainingSummary({ bank, final }: { bank: Bank; final: SessionFinalizedEvent['payload'] }) {
  const { createSession, projection, manifest, sessions } = useLearning()
  const navigate = useNavigate()
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const feedback = useMemo(() => {
    const ids = final.questions.flatMap(item => item.answer.status === 'answered' ? [item.answer.attempt_id] : [])
    return projection && ids.length ? trainingFeedback(ids, projection) : null
  }, [final, projection])
  const scheduled = useMemo(() => {
    if (!projection || !manifest || bank.release !== manifest.release) return []
    const numbers = new Map(final.questions.map((item, index) => [item.question_id, index + 1]))
    const ids = final.questions.flatMap(item => item.answer.status === 'answered' ? [item.answer.attempt_id] : [])
    const questions = manifest.questions.filter(item => numbers.has(item.id))
    return sessionReviews(questions, projection, ids).map(item => ({ ...item, number: numbers.get(item.id) }))
  }, [bank.release, final, manifest, projection])
  const chapter = useMemo(() => {
    const ids = new Set(final.questions.map(item => item.question_id))
    const records = bank.questions.filter(record => ids.has(record.question.id))
    const id = records[0]?.question.chapter_id
    if (!id || records.some(record => record.question.chapter_id !== id)) return null
    const pool = bank.questions.filter(record => record.question.chapter_id === id)
    const report = chapterDiagnostics(pool, projection).get(id)!
    return { id, pool, report }
  }, [bank, final, projection])
  if (!feedback && !chapter) return null

  async function continueTraining() {
    if (!chapter?.report.weakest || starting) return
    setStarting(true)
    setError('')
    try {
      const records = trainingPool(shuffled(chapter.pool), chapter.report, chapter.report.weakest, practicedQuestionIds(projection)).slice(0, 10)
      const sessionId = await createSession({ mode: 'practice', bank_release: bank.release, subject_id: final.subject_id, questions: sessionDefinitions(records), preserve_question_order: true })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '暂时无法开始练习，请重试。')
      setStarting(false)
    }
  }

  return (
    <section className="grid gap-3 border-t border-slate-200 pt-4" aria-label="训练复盘">
      <h3 className="font-semibold text-violet-950">训练复盘</h3>
      {feedback ? <p className="flex flex-wrap gap-x-5 gap-y-2 text-sm tabular-nums">
        <strong className="text-violet-800">已纠正 {feedback.corrected} 题</strong>
        <span>旧错题仍有失分 {feedback.stillWrong} 题</span>
        <span>首次作答 {feedback.first} 题</span>
      </p> : <p className="text-sm text-slate-600">本次没有可比较的作答记录。</p>}
      {scheduled[0] && (
        <div className="flex flex-wrap items-start justify-between gap-x-4 text-sm">
          <details>
            <summary className="min-h-11 cursor-pointer py-3 font-semibold text-violet-800">本次复习安排 · 最早 {scheduled[0].due}</summary>
            <ol className="grid gap-2 pb-2 tabular-nums">
              {scheduled.map(item => <li key={item.id}>第 {item.number} 题 · {item.interval} 天间隔 · {memoryStage(item.interval)} · <time dateTime={item.due}>{item.due}</time></li>)}
            </ol>
          </details>
          <Link className="inline-flex min-h-11 items-center font-semibold text-violet-800 underline underline-offset-4" to="/review?type=spaced">查看复习日历</Link>
        </div>
      )}
      {chapter && bank.release === manifest?.release && (
        <div className="flex flex-wrap gap-2">
          {chapter.report.weakest && <Button disabled={!sessions || starting} aria-busy={starting} onClick={() => void continueTraining()}>
            {starting ? '正在组卷…' : `继续补弱 · ${QUESTION_TYPE_LABELS[chapter.report.weakest]}`}
          </Button>}
          <Button asChild variant="secondary"><Link to={`/practice?subject=${final.subject_id}&diagnosis=${chapter.id}`}>返回章节诊断</Link></Button>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  )
}

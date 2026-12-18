import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import type { Bank } from '@/domain/content.ts'
import type { AttemptSubmittedEvent, SessionFinalizedEvent, StudyEvent } from '@/domain/events.ts'
import { sessionOrder } from '@/domain/session-order.ts'
import { gradeAttempt } from '@/domain/grading.ts'
import type { Projection } from '@/domain/projection.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { answerText, correctAnswerLetters, formatPercent, QUESTION_TYPE_LABELS, recordsForSession } from '@/features/learning/question-utils.ts'

import type { DraftAiGrade } from './draft-ai-feedback.tsx'
import { QuestionCard, SubjectiveMarkdown } from './question-card.tsx'
import { TrainingSummary } from './training-summary.tsx'
import { SelfGradeForm } from './self-grade-form.tsx'

interface SessionResultsProps {
  bank: Bank
  final: SessionFinalizedEvent['payload']
  events: readonly StudyEvent[]
  projection: Projection | null
  draftGrades: Readonly<Record<string, DraftAiGrade>>
}

const statusLabels = {
  correct: { text: '回答正确', variant: 'success' },
  incorrect: { text: '回答错误', variant: 'error' },
  unanswered: { text: '未作答', variant: 'neutral' },
  pending: { text: '待自评', variant: 'warning' },
  assessed: { text: '已自评', variant: 'info' },
} as const

function resultRows(bank: Bank, final: SessionResultsProps['final'], events: SessionResultsProps['events'], projection: Projection | null) {
  const attempts = new Map<string, AttemptSubmittedEvent>()
  for (const event of events) {
    if (event.event_type === 'attempt.submitted') attempts.set(event.event_id, event)
  }
  const records = recordsForSession(bank, final.questions)
  const order = sessionOrder(final.mode, records.map(({ question }) => question.type))
  return order.map(({ position }) => {
    const { answer: saved } = final.questions[position]!
    const record = records[position]!
    const { question } = record
    const answer = saved.status === 'answered' ? saved.answer : null
    const attempt = saved.status === 'answered' ? attempts.get(saved.attempt_id) : undefined
    const grade = attempt ? projection?.latestSelfGrades[attempt.event_id] ?? null : null
    const objective = answer && question.type !== 'subjective'
      ? gradeAttempt({ question_type: question.type, max_score: question.max_score, answer }, { answer: question.answer })
      : null
    let status: keyof typeof statusLabels = 'unanswered'
    if (objective) status = objective.correct ? 'correct' : 'incorrect'
    else if (answer) status = grade ? 'assessed' : 'pending'
    return { record, answer, attempt, grade, status, score: objective?.score ?? grade?.payload.self_score ?? 0 }
  })
}

function ResultQuestion({ row, index, bank, favorite, initiallyOpen, draftGrade, onToggleFavorite }: {
  row: ReturnType<typeof resultRows>[number]
  index: number
  bank: Bank
  favorite: boolean
  initiallyOpen: boolean
  draftGrade: DraftAiGrade | undefined
  onToggleFavorite(): void
}) {
  const [opened, setOpened] = useState(initiallyOpen)
  const { record, answer, attempt, grade, score, status } = row
  const { question } = record
  const label = statusLabels[status]
  const subjective = question.type === 'subjective'
  const matchingDraftGrade = answer && 'text' in answer && answer.text.trim() === draftGrade?.answer ? draftGrade : undefined

  return (
    <li className="glass-well min-w-0 rounded-xl">
      <details className="group" open={initiallyOpen} onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true)
      }}>
        <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-2 [&::-webkit-details-marker]:hidden">
          <span aria-hidden="true" className="text-violet-900 group-open:rotate-90">›</span>
          <span className="font-semibold text-violet-950">第 {index + 1} 题</span>
          <span className="text-sm text-slate-700">{QUESTION_TYPE_LABELS[question.type]}</span>
          <Badge variant={label.variant}>{label.text}</Badge>
          {status !== 'pending' && <span className="ml-auto text-sm tabular-nums text-slate-700">{score} / {question.max_score} 分</span>}
        </summary>
        {opened && (
          <div className="grid gap-4 px-2 pb-2 sm:px-4 sm:pb-4">
            <QuestionCard
              record={record}
              answer={answer}
              onChange={() => undefined}
              disabled
              revealAnswer
              favorite={favorite}
              onToggleFavorite={onToggleFavorite}
              terms={bank.subjects.find(({ id }) => id === question.subject_id)?.terms.filter(({ id }) => question.term_ids.includes(id)) ?? []}
              showSubjectiveEditor={false}
            />
            <Card title="答案与解析" className={subjective ? 'glass-panel-reading' : undefined}>
              <div className="grid gap-4">
                <div className={subjective ? 'glass-well grid gap-2 rounded-xl p-4' : undefined}>
                  <h4 className="font-semibold text-violet-950">你的答案</h4>
                  <p className="leading-7 whitespace-pre-wrap wrap-anywhere text-slate-700">{answerText(answer, question)}</p>
                </div>
                <div className="grid gap-2">
                  <h4 className="font-semibold text-violet-950">{subjective ? '参考答案' : `正确答案 ${correctAnswerLetters(question)}`}</h4>
                  {subjective ? <SubjectiveMarkdown>{question.reference_answer}</SubjectiveMarkdown> : <MarkdownContent>{question.analysis}</MarkdownContent>}
                  {question.source.answer_page && <p className="text-sm text-slate-600">来源 PDF 第 {question.source.answer_page} 页</p>}
                </div>
                {grade && <p className="font-semibold text-violet-900">自评得分：{grade.payload.self_score} / {grade.payload.max_score}</p>}
              </div>
            </Card>
            {subjective && answer && (attempt
              ? <SelfGradeForm attempt={attempt} question={question} existing={grade} draftGrade={matchingDraftGrade} />
              : <p className="px-2 pb-2 text-sm text-slate-700">作答记录同步后可自评。</p>)}
          </div>
        )}
      </details>
    </li>
  )
}

export function SessionResults({ bank, final, events, projection, draftGrades }: SessionResultsProps) {
  const { toggleFavorite } = useLearning()
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { headingRef.current?.focus() }, [])

  const rows = resultRows(bank, final, events, projection)
  const exam = final.exam_id ? bank.exams.find((item) => item.exam_id === final.exam_id) : null
  const counts = { correct: 0, incorrect: 0, unanswered: 0, pending: 0, assessed: 0 }
  let total = 0
  let score = 0
  for (const row of rows) {
    counts[row.status] += 1
    total += row.record.question.max_score
    score += row.score
  }
  const gradedObjective = counts.correct + counts.incorrect
  const accuracy = gradedObjective > 0 ? counts.correct / gradedObjective : null
  const passed = exam && score >= exam.pass_score

  return (
    <div className="grid gap-6">
      <h1 ref={headingRef} tabIndex={-1} className="session-heading text-2xl font-bold text-violet-950">
        {final.mode === 'exam' ? '考试成绩与解析' : '练习结果与解析'}
      </h1>
      <Card aria-labelledby="session-overview" className="grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="session-overview" className="font-bold text-violet-950">成绩总览</h2>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 text-violet-950">
              <span className="text-sm font-semibold">{counts.pending > 0 ? '当前得分' : '总分'}</span>
              <strong className="text-4xl leading-none tabular-nums">{score}</strong>
              <span className="tabular-nums">/ {total} 分</span>
            </div>
          </div>
          <Button asChild variant="secondary"><Link to="/review">查看个人错题集</Link></Button>
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
          <span>已作答 {rows.length - counts.unanswered} / {rows.length}</span>
          {accuracy !== null && <span>已答客观题正确率 {formatPercent(accuracy)}</span>}
          {final.final_reason === 'timeout' && <span>时间到期自动交卷</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          <Badge variant="success">正确 {counts.correct}</Badge>
          <Badge variant="error">错误 {counts.incorrect}</Badge>
          <Badge>未作答 {counts.unanswered}</Badge>
          {counts.pending > 0 && <Badge variant="warning">待自评 {counts.pending}</Badge>}
          {counts.assessed > 0 && <Badge variant="info">已自评 {counts.assessed}</Badge>}
          {exam && counts.pending === 0 && <Badge variant={passed ? 'success' : 'error'}>{passed ? '达到合格分' : '未达到合格分'}</Badge>}
        </div>
        {final.mode === 'practice' && <TrainingSummary bank={bank} final={final} />}
      </Card>
      <Card aria-labelledby="session-question-results">
        <h2 id="session-question-results" className="mb-3 text-lg font-bold text-violet-950">逐题结果</h2>
        <ol className="grid gap-2">
          {rows.map((row, index) => (
            <ResultQuestion
              key={row.record.question.id}
              row={row}
              index={index}
              bank={bank}
              favorite={projection?.favorites[row.record.question.id] ?? false}
              initiallyOpen={rows.length === 1}
              draftGrade={draftGrades[row.record.question.id]}
              onToggleFavorite={() => { void toggleFavorite(row.record) }}
            />
          ))}
        </ol>
      </Card>
    </div>
  )
}

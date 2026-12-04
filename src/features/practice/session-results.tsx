import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import type { Bank, QuestionVersionRecord, Term } from '@/domain/content.ts'
import type { AttemptSubmittedEvent, SessionFinalizedEvent, StudyEvent } from '@/domain/events.ts'
import type { Projection } from '@/domain/projection.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { answerText, correctAnswerText, recordsForSession } from '@/features/learning/question-utils.ts'

import { QuestionCard } from './question-card.tsx'
import { SelfGradeForm } from './self-grade-form.tsx'

interface SessionResultsProps {
  bank: Bank
  final: SessionFinalizedEvent['payload']
  events: readonly StudyEvent[]
  projection: Projection | null
}

function termsFor(bank: Bank, record: QuestionVersionRecord): Term[] {
  const subject = bank.subjects.find((item) => item.id === record.question.subject_id)
  return subject?.terms.filter((term) => record.question.term_ids.includes(term.id)) ?? []
}

export function SessionResults({ bank, final, events, projection }: SessionResultsProps) {
  const { toggleFavorite } = useLearning()
  const records = recordsForSession(bank, final.questions)
  const exam = final.exam_id ? bank.exams.find((item) => item.exam_id === final.exam_id) : null
  const attempts = final.questions.flatMap((question) => {
    const savedAnswer = question.answer
    if (savedAnswer.status !== 'answered') return []
    const attempt = events.find((event): event is AttemptSubmittedEvent => event.event_type === 'attempt.submitted' && event.event_id === savedAnswer.attempt_id)
    return attempt ? [{ question, attempt }] : []
  })
  const objectiveScore = attempts.reduce((sum, item) => sum + (item.attempt.payload.correct === null ? 0 : item.attempt.payload.score), 0)
  const selfScore = attempts.reduce((sum, item) => sum + (projection?.latestSelfGrades[item.attempt.event_id]?.payload.self_score ?? 0), 0)
  const pending = attempts.filter((item) => item.attempt.payload.question_type === 'subjective' && !projection?.latestSelfGrades[item.attempt.event_id]).length
  const total = final.questions.reduce((sum, question) => sum + (records.find((record) => record.question.id === question.question_id)?.question.max_score ?? 0), 0)

  return (
    <div className="grid gap-6">
      <Card title={final.mode === 'exam' ? '考试成绩与解析' : '练习结果与解析'}>
        <div className="flex flex-wrap gap-2">
          <Badge variant="info">客观得分 {objectiveScore}</Badge>
          <Badge variant="info">主观自评 {selfScore}</Badge>
          <Badge variant={pending > 0 ? 'warning' : 'success'}>待自评 {pending}</Badge>
          <Badge>总分 {objectiveScore + selfScore} / {total}</Badge>
          {exam && pending === 0 && <Badge variant={objectiveScore + selfScore >= exam.pass_score ? 'success' : 'error'}>{objectiveScore + selfScore >= exam.pass_score ? '达到合格分' : '未达到合格分'}</Badge>}
        </div>
        <p className="mt-3 text-sm text-slate-600">交卷原因：{final.final_reason === 'manual' ? '手动交卷' : '时间到期'}。空白题按 0 分处理，不生成作答记录。</p>
        <Button asChild variant="secondary" className="mt-4"><Link to="/review">查看个人错题集</Link></Button>
      </Card>
      {records.map((record, index) => {
        const saved = final.questions[index]
        const answer = saved?.answer.status === 'answered' ? saved.answer.answer : null
        const attempt = attempts.find((item) => item.question.question_id === record.question.id)?.attempt ?? null
        const grade = attempt ? projection?.latestSelfGrades[attempt.event_id] ?? null : null
        return (
          <section key={record.question.id} className="grid gap-4" aria-label={`第 ${index + 1} 题解析`}>
            <h2 className="text-xl font-bold">第 {index + 1} 题</h2>
            <QuestionCard
              record={record}
              answer={answer}
              onChange={() => undefined}
              disabled
              favorite={projection?.favorites[record.question.id] ?? false}
              onToggleFavorite={() => { void toggleFavorite(record) }}
              terms={termsFor(bank, record)}
              feedback={attempt?.payload.correct ?? undefined}
            />
            <Card title="答案与解析">
              <p className="font-semibold">你的答案：</p>
              <p className="mt-1 whitespace-pre-wrap text-slate-700">{answerText(answer, record.question)}</p>
              <p className="mt-4 font-semibold">参考答案：</p>
              <MarkdownContent className="mt-1">{correctAnswerText(record.question)}</MarkdownContent>
              {record.question.type !== 'subjective' && <MarkdownContent className="mt-4">{record.question.analysis}</MarkdownContent>}
              {record.question.source.answer_page && <p className="mt-2 text-sm text-slate-600">来源 PDF 第 {record.question.source.answer_page} 页</p>}
              {grade && <p className="mt-4 font-semibold text-violet-900">自评得分：{grade.payload.self_score} / {grade.payload.max_score}</p>}
            </Card>
            {attempt && record.question.type === 'subjective' && <SelfGradeForm attempt={attempt} question={record.question} existing={grade} />}
          </section>
        )
      })}
    </div>
  )
}

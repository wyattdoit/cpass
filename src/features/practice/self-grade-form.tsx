import { useId, useState } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import type { AiRubricResult } from '@/data/supabase/subjective-grading-api.ts'
import type { SubjectiveQuestion } from '@/domain/content.ts'
import type { AttemptSelfGradedEvent, AttemptSubmittedEvent, RubricResult } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'

interface SelfGradeFormProps {
  attempt: AttemptSubmittedEvent
  question: SubjectiveQuestion
  existing: AttemptSelfGradedEvent | null
}

function normalizeAnswer(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim()
}

export function SelfGradeForm({ attempt, question, existing }: SelfGradeFormProps) {
  const { requestAiGrade, submitSelfGrade } = useLearning()
  const formId = useId()
  const [scores, setScores] = useState<Record<string, number>>(() => Object.fromEntries(question.rubric.map((item) => [
    item.id,
    existing?.payload.rubric_results.find((result) => result.rubric_id === item.id)?.score ?? 0,
  ])))
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [grading, setGrading] = useState(false)
  const [gradingError, setGradingError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<Record<string, AiRubricResult> | null>(null)
  const busy = grading || saving
  const total = question.rubric.reduce((sum, item) => sum + (scores[item.id] ?? 0), 0)
  const answer = attempt.payload.answer
  const answerText = answer && 'text' in answer ? answer.text : ''
  const canSuggestFullScore = !existing && !suggestions && answerText
    && normalizeAnswer(answerText) === normalizeAnswer(question.reference_answer)
    && question.rubric.reduce((sum, item) => sum + item.score, 0) === question.max_score

  const gradeWithAi = async () => {
    if (!requestAiGrade || !answerText.trim() || busy) return
    setGrading(true)
    setGradingError(null)
    setMessage(null)
    try {
      const results = await requestAiGrade(question, answerText)
      setScores(Object.fromEntries(results.map(({ rubric_id, score }) => [rubric_id, score])))
      setSuggestions(Object.fromEntries(results.map((result) => [result.rubric_id, result])))
    } catch (cause) {
      setGradingError(cause instanceof Error ? cause.message : '暂时无法完成 AI 批改。')
    } finally {
      setGrading(false)
    }
  }

  const submit = async () => {
    setMessage(null)
    setSaving(true)
    const results: RubricResult[] = question.rubric.map((item) => ({ rubric_id: item.id, score: scores[item.id] ?? 0 }))
    try {
      await submitSelfGrade(attempt, results)
      setMessage({ kind: 'success', text: '自评已保存' })
    } catch (cause) {
      setMessage({ kind: 'error', text: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="glass-well grid gap-3 rounded-xl p-4">
      <h4 className="font-bold text-violet-950">{existing ? '修正主观题自评' : '主观题自评'}</h4>
      {question.source.kind === 'practice_material' && <p className="text-sm text-slate-600">按参考答案核对每个小问。下方分值用于练习自评。</p>}
      {requestAiGrade && answerText.trim() && !suggestions && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" aria-busy={grading} disabled={busy} onClick={() => void gradeWithAi()}>
            {grading ? 'AI 批改中…' : 'AI 批改'}
          </Button>
          <p className="text-sm text-slate-600">点击后会将题目和本次作答发送给 DeepSeek。</p>
        </div>
      )}
      <p aria-live="polite" className="text-sm text-slate-700 empty:hidden">
        {suggestions && '已填入 AI 建议分。核对或修改后，点击「保存自评」。'}
      </p>
      {gradingError && <p role="alert" className="text-sm text-red-700">{gradingError}</p>}
      {canSuggestFullScore && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-sm text-slate-700">作答文字与参考答案一致，建议满分。</p>
          <Button variant="secondary" disabled={busy} onClick={() => {
            setScores(Object.fromEntries(question.rubric.map(({ id, score }) => [id, score])))
          }}>填入建议分数</Button>
        </div>
      )}
      {question.rubric.map((item, index) => {
        const suggestion = suggestions?.[item.id]
        const reasonId = `${formId}-reason-${index}`
        return (
          <div key={item.id} className="grid gap-1 text-sm">
            <label className="grid gap-1">
              <span>{item.description}（{item.score} 分）</span>
              <input
                type="number"
                min={0}
                max={item.score}
                step={1}
                disabled={grading}
                value={scores[item.id] ?? 0}
                aria-describedby={suggestion ? reasonId : undefined}
                onChange={(event) => {
                  const value = Math.max(0, Math.min(item.score, Math.floor(Number(event.target.value))))
                  setScores((previous) => ({ ...previous, [item.id]: value }))
                }}
                className="glass-input min-h-11 rounded-lg border px-3"
              />
            </label>
            {suggestion && (
              <p id={reasonId} className="break-words text-slate-600">AI 建议 {suggestion.score} 分。{suggestion.reason}</p>
            )}
          </div>
        )
      })}
      <div className="flex flex-wrap items-center gap-3">
        <Button aria-busy={saving} onClick={() => void submit()} disabled={busy || total > question.max_score}>{saving ? '正在保存…' : `保存自评（${total} / ${question.max_score} 分）`}</Button>
        {message && <span role={message.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${message.kind === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{message.text}</span>}
      </div>
    </div>
  )
}

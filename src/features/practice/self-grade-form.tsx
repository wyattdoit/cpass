import { useState } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import type { SubjectiveQuestion } from '@/domain/content.ts'
import type { AttemptSelfGradedEvent, AttemptSubmittedEvent, RubricResult } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'

interface SelfGradeFormProps {
  attempt: AttemptSubmittedEvent
  question: SubjectiveQuestion
  existing: AttemptSelfGradedEvent | null
}

export function SelfGradeForm({ attempt, question, existing }: SelfGradeFormProps) {
  const { submitSelfGrade } = useLearning()
  const [scores, setScores] = useState<Record<string, number>>(() => Object.fromEntries(question.rubric.map((item) => [
    item.id,
    existing?.payload.rubric_results.find((result) => result.rubric_id === item.id)?.score ?? 0,
  ])))
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const total = question.rubric.reduce((sum, item) => sum + (scores[item.id] ?? 0), 0)

  const submit = async () => {
    setMessage(null)
    setSaving(true)
    const results: RubricResult[] = question.rubric.map((item) => ({ rubric_id: item.id, score: scores[item.id] ?? 0 }))
    try {
      await submitSelfGrade(attempt, results)
      setMessage('自评已保存')
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid gap-3 rounded-xl bg-violet-50 p-4">
      <h4 className="font-bold text-violet-950">{existing ? '修正主观题自评' : '主观题自评'}</h4>
      {question.rubric.map((item) => (
        <label key={item.id} className="grid gap-1 text-sm">
          <span>{item.description}（{item.score} 分）</span>
          <input
            type="number"
            min={0}
            max={item.score}
            step={1}
            value={scores[item.id] ?? 0}
            onChange={(event) => {
              const value = Math.max(0, Math.min(item.score, Math.floor(Number(event.target.value))))
              setScores((previous) => ({ ...previous, [item.id]: value }))
            }}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-3"
          />
        </label>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void submit()} disabled={saving || total > question.max_score}>{saving ? '正在保存…' : `保存自评（${total} / ${question.max_score} 分）`}</Button>
        {message && <span role="status" className="text-sm">{message}</span>}
      </div>
    </div>
  )
}

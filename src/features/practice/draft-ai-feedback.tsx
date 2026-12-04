import { Button } from '@/components/ui/Button.tsx'
import type { AiRubricResult } from '@/data/supabase/subjective-grading-api.ts'
import type { SubjectiveQuestion } from '@/domain/content.ts'

export type DraftAiGrade = { answer: string } & (
  | { status: 'grading' }
  | { status: 'ready'; results: AiRubricResult[] }
  | { status: 'error'; message: string }
)

export function DraftAiFeedback({ question, answer, grade, available, disabled, onGrade }: {
  question: SubjectiveQuestion
  answer: string
  grade: DraftAiGrade | undefined
  available: boolean
  disabled: boolean
  onGrade(): void
}) {
  const current = grade?.answer === answer ? grade : undefined
  const grading = grade?.status === 'grading'
  const suggestions = current?.status === 'ready' ? current.results : null
  const results = new Map(suggestions?.map((item) => [item.rubric_id, item]))
  const summary = suggestions ? `AI 建议得分 ${suggestions.reduce((sum, { score }) => sum + score, 0)} / ${question.max_score} 分` : ''

  return (
    <div className="grid gap-3">
      {available && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button variant="secondary" disabled={disabled || !answer || grading || Boolean(suggestions)} aria-busy={grading} onClick={onGrade}>
            {grading ? 'AI 批改中…' : suggestions ? '已批改当前草稿' : 'AI 批改'}
          </Button>
          <p className="text-sm text-slate-600">点击后将题目与草稿发给 DeepSeek，草稿仍可编辑。</p>
        </div>
      )}
      {current?.status === 'error' && <p role="alert" className="text-sm text-red-700">{current.message}</p>}
      <p className="sr-only" role="status">{summary}</p>
      {suggestions && (
        <section className="grid gap-3 rounded-xl border border-violet-200 bg-white/80 p-4">
          <p aria-hidden="true" className="font-bold text-violet-950">{summary}</p>
          <ul className="grid gap-3 divide-y divide-slate-200 text-sm">
            {question.rubric.map((item) => {
              const result = results.get(item.id)
              if (!result) return null
              return (
                <li key={item.id} className="space-y-1 wrap-anywhere not-first:pt-3">
                  <p className="font-semibold text-slate-800">{item.description}（{result.score} / {item.score} 分）</p>
                  <p className="leading-6 text-slate-700">{result.reason}</p>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}

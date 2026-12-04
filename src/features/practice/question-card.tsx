import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { cn } from '@/components/ui/cn'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import type { QuestionVersionRecord, Term } from '@/domain/content.ts'
import type { AttemptAnswer } from '@/domain/events.ts'

import { QUESTION_TYPE_LABELS, toggleMultipleChoice } from '@/features/learning/question-utils.ts'

interface QuestionCardProps {
  record: QuestionVersionRecord
  answer: AttemptAnswer | { text: '' } | null
  onChange(answer: AttemptAnswer | { text: '' } | null): void
  disabled?: boolean
  favorite: boolean
  onToggleFavorite(): void
  terms?: readonly Term[]
  feedback?: boolean | null | undefined
  shortcuts?: boolean
}

export function QuestionCard({ record, answer, onChange, disabled = false, favorite, onToggleFavorite, terms = [], feedback, shortcuts = false }: QuestionCardProps) {
  const { question } = record
  const selected = answer && 'selected_option' in answer ? answer.selected_option : null
  const selectedMany = answer && 'selected_options' in answer ? answer.selected_options : []
  const text = answer && 'text' in answer ? answer.text : ''
  const shortOptions = question.type !== 'subjective' && question.options.every((option) => option.text.length <= 24)

  return (
    <article className={cn('glass-panel glass-panel-reading grid min-w-0', shortcuts ? 'gap-2 rounded-2xl p-3 sm:gap-3 sm:p-4' : 'gap-5 rounded-3xl p-4 sm:p-6')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Badge variant="info">{QUESTION_TYPE_LABELS[question.type]}</Badge>
          <Badge>{question.max_score} 分</Badge>
          <Badge>难度 {question.difficulty}</Badge>
        </div>
        <Button variant="ghost" onClick={onToggleFavorite} aria-pressed={favorite}>{favorite ? '取消收藏' : '收藏'}</Button>
      </div>
      {question.source.kind === 'practice_material' && (
        <p className="text-sm text-slate-600">
          {question.source.label}
          {question.source.year && <> · {question.source.year} 版</>}
          {question.source.question_number && <> · {question.source.question_number}</>}
          {question.source.page && <> · PDF 第 {question.source.page} 页</>}
        </p>
      )}
      <MarkdownContent className={shortcuts ? 'text-base leading-6' : 'text-lg leading-8'}>{question.stem}</MarkdownContent>
      {question.type !== 'subjective' && (
        <fieldset className={cn('grid min-w-0', shortcuts ? 'gap-2 sm:grid-cols-2' : 'gap-3', shortcuts && shortOptions && 'min-[360px]:grid-cols-2')} disabled={disabled}>
          <legend className="mb-1 text-sm font-semibold text-slate-700">{question.type === 'single_choice' ? '选择一个答案' : '选择所有正确答案'}</legend>
          {question.options.map((option, index) => {
            const checked = question.type === 'single_choice' ? selected === option.id : selectedMany.includes(option.id)
            const shortcut = shortcuts && index < 4 ? String(index + 1) : undefined
            return (
              <label key={option.id} className={cn('glass-answer flex min-h-11 min-w-0 cursor-pointer rounded-xl border', shortcuts ? 'items-baseline gap-2 px-3 py-2' : 'items-start gap-3 p-3')}>
                <input
                  className={cn('shrink-0', shortcuts ? 'relative top-0.5 size-4' : 'mt-1 size-5')}
                  type={question.type === 'single_choice' ? 'radio' : 'checkbox'}
                  name={question.type === 'single_choice' ? `answer-${question.id}` : undefined}
                  checked={checked}
                  aria-keyshortcuts={disabled ? undefined : shortcut}
                  onChange={() => {
                    if (question.type === 'single_choice') onChange({ selected_option: option.id })
                    else onChange(toggleMultipleChoice(answer, option.id))
                  }}
                />
                {shortcut && <kbd aria-hidden="true" className="shrink-0 rounded bg-violet-100 px-1 text-xs font-semibold text-violet-950">{shortcut}</kbd>}
                <MarkdownContent>{option.text}</MarkdownContent>
              </label>
            )
          })}
        </fieldset>
      )}
      {question.type === 'subjective' && (
        <div className="grid gap-2">
          <label htmlFor={`answer-${question.id}`} className="text-sm font-semibold text-slate-700">作答内容（最多 5000 字）</label>
          <textarea
            id={`answer-${question.id}`}
            className="glass-input min-h-48 w-full rounded-xl border p-3 text-base"
            value={text}
            disabled={disabled}
            onChange={(event) => {
              const value = Array.from(event.target.value).slice(0, 5000).join('')
              onChange(value ? { text: value } : { text: '' })
            }}
          />
          <span className="text-sm text-slate-500">{Array.from(text).length} / 5000 字</span>
        </div>
      )}
      {feedback !== undefined && (
        <p role="status" className={cn('rounded-xl font-semibold', shortcuts ? 'px-3 py-2 text-sm' : 'p-3', feedback ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-900')}>
          {feedback ? '回答正确' : '回答错误'}
        </p>
      )}
      {terms.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="相关术语">
          {terms.map((term) => (
            <details key={term.id} className="rounded-lg bg-slate-100 px-3 py-2 text-sm">
              <summary className="min-h-6 cursor-pointer font-semibold">{term.zh} · {term.en}</summary>
              <p className="mt-2 max-w-md leading-6 text-slate-600">{term.note ?? term.abbr ?? '暂无术语说明'}</p>
            </details>
          ))}
        </div>
      )}
    </article>
  )
}

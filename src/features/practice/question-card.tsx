import type { ReactNode } from 'react'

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
  shortcuts?: boolean
  showSubjectiveEditor?: boolean
  answerActions?: ReactNode
}

export function SubjectiveMarkdown({ children }: { children: string }) {
  return (
    <MarkdownContent className="text-base leading-8 text-slate-800 [&_li+li]:mt-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mb-3 [&_p]:whitespace-pre-line [&_ul]:list-disc [&_ul]:pl-6 [&>:last-child]:mb-0">
      {children}
    </MarkdownContent>
  )
}

export function QuestionCard({ record, answer, onChange, disabled = false, favorite, onToggleFavorite, terms = [], shortcuts = false, showSubjectiveEditor = true, answerActions }: QuestionCardProps) {
  const { question } = record
  const selected = answer && 'selected_option' in answer ? answer.selected_option : null
  const selectedMany = answer && 'selected_options' in answer ? answer.selected_options : []
  const text = answer && 'text' in answer ? answer.text : ''
  const subjective = question.type === 'subjective'
  const shortOptions = question.type !== 'subjective' && question.options.every((option) => option.text.length <= 24)

  return (
    <article className={cn('glass-panel glass-panel-reading grid min-w-0', shortcuts && !subjective ? 'gap-2 rounded-2xl p-3 sm:gap-3 sm:p-4' : 'gap-5 rounded-3xl p-4 sm:p-6')}>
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
      {subjective ? (
        <section aria-labelledby={`stem-${question.id}`} className="grid gap-2 border-t border-slate-200 pt-4">
          <p id={`stem-${question.id}`} className="font-bold text-violet-950">题目与作答要求</p>
          <SubjectiveMarkdown>{question.stem}</SubjectiveMarkdown>
        </section>
      ) : <MarkdownContent className={shortcuts ? 'text-base leading-6' : 'text-lg leading-8'}>{question.stem}</MarkdownContent>}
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
      {subjective && showSubjectiveEditor && (
        <div className="glass-well grid min-w-0 gap-3 rounded-xl p-3 sm:p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <label htmlFor={`answer-${question.id}`} className="font-bold text-violet-950">作答内容</label>
            <span id={`answer-count-${question.id}`} className="text-sm tabular-nums text-slate-600">{Array.from(text).length} / 5000 字</span>
          </div>
          <textarea
            id={`answer-${question.id}`}
            aria-describedby={`answer-count-${question.id}`}
            className="glass-input min-h-56 w-full resize-y rounded-xl border p-3 text-base leading-7 sm:p-4"
            value={text}
            disabled={disabled}
            onChange={(event) => {
              const value = Array.from(event.target.value).slice(0, 5000).join('')
              onChange(value ? { text: value } : { text: '' })
            }}
          />
          {answerActions}
        </div>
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

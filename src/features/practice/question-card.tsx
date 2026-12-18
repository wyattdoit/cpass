import type { ReactNode } from 'react'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { cn } from '@/components/ui/cn'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import type { QuestionVersionRecord, Term } from '@/domain/content.ts'
import type { AttemptAnswer } from '@/domain/events.ts'

import { correctChoiceIds, MIN_MULTIPLE_CHOICE_SELECTIONS, optionLetter, QUESTION_TYPE_LABELS, toggleMultipleChoice } from '@/features/learning/question-utils.ts'

interface QuestionCardProps {
  record: QuestionVersionRecord
  answer: AttemptAnswer | { text: '' } | null
  onChange(answer: AttemptAnswer | { text: '' } | null): void
  disabled?: boolean
  favorite: boolean
  onToggleFavorite(): void
  terms?: readonly Term[]
  shortcuts?: boolean
  revealAnswer?: boolean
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

export function QuestionCard({ record, answer, onChange, disabled = false, favorite, onToggleFavorite, terms = [], shortcuts = false, revealAnswer = false, showSubjectiveEditor = true, answerActions }: QuestionCardProps) {
  const { question } = record
  const selected = answer && 'selected_option' in answer ? answer.selected_option : null
  const selectedMany = answer && 'selected_options' in answer ? answer.selected_options : []
  const text = answer && 'text' in answer ? answer.text : ''
  const subjective = question.type === 'subjective'
  const multipleChoice = question.type === 'multiple_choice'
  const missingSelections = Math.max(MIN_MULTIPLE_CHOICE_SELECTIONS - selectedMany.length, 0)
  const correctIds = revealAnswer && question.type !== 'subjective' ? correctChoiceIds(question) : []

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
        <fieldset className="min-w-0" disabled={disabled} aria-describedby={multipleChoice && !revealAnswer ? `selection-hint-${question.id}` : undefined}>
          <legend className="sr-only">{question.type === 'single_choice' ? '选择一个答案' : '选择所有正确答案'}</legend>
          <div className="grid min-w-0 divide-y divide-slate-200 border-y border-slate-200">
            {question.options.map((option, index) => {
              const checked = question.type === 'single_choice' ? selected === option.id : selectedMany.includes(option.id)
              const shortcut = shortcuts && index < 4 ? String(index + 1) : undefined
              const correct = correctIds.includes(option.id)
              const incorrect = revealAnswer && checked && !correct
              return (
                <label key={option.id} className={cn(
                  'relative flex min-h-11 min-w-0 items-center gap-2.5 px-2 py-1.5 has-[:focus-visible]:z-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-violet-700 sm:px-3',
                  !disabled && 'cursor-pointer hover:bg-violet-50',
                  checked && !revealAnswer && 'bg-violet-100/80',
                  correct && 'bg-emerald-50',
                  incorrect && 'bg-red-50',
                )}>
                  <input
                    className="absolute left-2 size-7 cursor-[inherit] opacity-0 sm:left-3"
                    type={question.type === 'single_choice' ? 'radio' : 'checkbox'}
                    name={question.type === 'single_choice' ? `answer-${question.id}` : undefined}
                    checked={checked}
                    aria-keyshortcuts={disabled ? undefined : shortcut}
                    onChange={() => {
                      if (question.type === 'single_choice') onChange({ selected_option: option.id })
                      else onChange(toggleMultipleChoice(answer, option.id))
                    }}
                  />
                  <span className={cn('grid size-7 shrink-0 place-items-center rounded-full border text-sm font-semibold', checked && !revealAnswer ? 'border-violet-700 bg-violet-700 text-white' : 'border-slate-300 text-slate-800')}>{optionLetter(index)}</span>
                  <MarkdownContent className="flex-1">{option.text}</MarkdownContent>
                  {correct && <span className="shrink-0 text-xs font-semibold text-emerald-800">正确选项</span>}
                  {incorrect && <span className="shrink-0 text-xs font-semibold text-red-800">你的误选</span>}
                </label>
              )
            })}
          </div>
          {multipleChoice && !revealAnswer && (
            <p id={`selection-hint-${question.id}`} role="status" className={cn('mt-2 text-sm font-medium', missingSelections > 0 ? 'text-amber-800' : 'text-emerald-800')}>
              {missingSelections > 0
                ? `多选题至少选择 2 项${selectedMany.length > 0 ? `，还需选择 ${missingSelections} 项` : ''}`
                : `已选择 ${selectedMany.length} 项，可以提交`}
            </p>
          )}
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

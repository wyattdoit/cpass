import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Progress } from '@/components/ui/Progress.tsx'
import type { ChapterMeta, QuestionType, QuestionVersionRecord } from '@/domain/content.ts'
import { QUESTION_TYPES } from '@/domain/primitives.ts'
import { formatPercent, QUESTION_TYPE_LABELS, shuffled } from '@/features/learning/question-utils.ts'
import { MIN_GRADED, rankWeakChapters, trainingPool, type ChapterReport } from './chapter-diagnostics.ts'
import { AiChapterAdvice } from './ai-chapter-advice.tsx'
import { pickPracticeQuestions } from './practice-selection.ts'

export function WeakChapters({ chapters, reports, onOpen }: {
  chapters: readonly ChapterMeta[]
  reports: ReadonlyMap<string, ChapterReport>
  onOpen(id: string): void
}) {
  const ranked = rankWeakChapters(reports).slice(0, 3)
  if (!ranked.length) return null
  return (
    <section className="glass-well grid gap-2 rounded-2xl p-4" aria-label="薄弱章节排名">
      <h3 className="font-bold text-violet-950">优先补练</h3>
      <p className="text-xs text-slate-600">按掌握率从低到高，列出已评分至少 {MIN_GRADED} 题且仍有失分的章节。</p>
      <div className="grid gap-2 lg:grid-cols-3">
        {ranked.map((id, index) => {
          const report = reports.get(id)!
          return (
            <button key={id} className="flex min-h-11 items-center gap-2 rounded-xl bg-white/70 px-3 py-2 text-left text-sm font-semibold text-violet-950 hover:bg-white" onClick={() => onOpen(id)}>
              <span className="text-violet-700">{index + 1}</span>
              <span className="flex-1">{chapters.find(item => item.id === id)?.title}</span>
              <span className="text-violet-800 tabular-nums">{formatPercent(report.mastered / report.graded)} ›</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

const mistakeLabels = { missing: '漏选', extra: '多选', mixed: '错选（有漏有多）' }

function advice(report: ChapterReport) {
  const { weakest, mistakes } = report
  if (!weakest) return report.graded ? '已评分的题目都拿到了满分，试试本章自测。' : '先做一次章节自测，评分后就能看到各题型的失分情况。'
  if (weakest === 'subjective') return '对照评分点检查每一步，补齐遗漏的计算过程或判断依据。'
  if (weakest === 'single_choice') return '先重做错题，逐项排除，并说出其余选项错在哪里。'
  if (mistakes.missing > Math.max(mistakes.extra, mistakes.mixed)) return '漏选最多。提交前再看一遍没选的选项，逐项核对题干条件。'
  if (mistakes.extra > Math.max(mistakes.missing, mistakes.mixed)) return '多选最多。给每个已选项找出依据，检查是否忽略了限制条件。'
  return '逐项判断对错，再核对已选和未选的选项，避免漏选或多选。'
}

function DiagnosisSummary({ report, total }: { report: ChapterReport; total: number }) {
  const { graded, mastered, pending, trend, mistakes } = report
  return (
    <div className="grid min-w-0 content-start gap-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h4 className="font-bold text-violet-950">章节诊断</h4>
        <span>掌握率 <strong className="text-lg text-violet-800">{graded ? formatPercent(mastered / graded) : '—'}</strong></span>
        <span>满分 {mastered} / 已评分 {graded} 题</span>
        {pending > 0 && <Link className="font-semibold text-violet-800 underline" to="/review?type=pending">待自评 {pending} 题</Link>}
      </div>
      <p className="text-xs leading-5 text-slate-600">
        每题只看最近一次有效作答，满分计为掌握。
        {total < MIN_GRADED && `样本不足，本章仅 ${total} 题，不参与排名。`}
        {total >= MIN_GRADED && graded < MIN_GRADED && `样本不足，再评 ${MIN_GRADED - graded} 题即可参与排名。`}
      </p>
      {QUESTION_TYPES.map(type => {
        const group = report.types[type]
        if (!group.graded) return null
        const earned = group.possible - group.lost
        return <Progress key={type} label={`${QUESTION_TYPE_LABELS[type]} · 得 ${earned} / ${group.possible} 分 · 失 ${group.lost} 分`} value={earned} max={group.possible} />
      })}
      {report.types.multiple_choice.lost > 0 && (
        <p>多选题错因 · 漏选 {mistakes.missing} 题 · 多选 {mistakes.extra} 题 · 错选（有漏有多）{mistakes.mixed} 题</p>
      )}
      {trend && <p>满分率变化 · 前 10 次 {formatPercent(trend.previous)} → 最近 10 次 {formatPercent(trend.recent)}</p>}
    </div>
  )
}

interface ChapterPanelProps {
  subject: string
  chapter: ChapterMeta
  report: ChapterReport
  records: readonly QuestionVersionRecord[]
  practiced: ReadonlySet<string>
  disabled: boolean
  onStart(records: readonly QuestionVersionRecord[]): void
}

export function ChapterPanel({ subject, chapter, report, records, practiced, disabled, onStart }: ChapterPanelProps) {
  const panel = useRef<HTMLElement>(null)
  const [count, setCount] = useState(10)
  const [choice, setChoice] = useState<QuestionType | null>(null)
  const type = choice && report.types[choice].lost ? choice : report.weakest
  const available = type ? trainingPool(records, report, type, practiced).length : 0
  const missed = records.filter(record => report.wrong.has(record.question.id))
  useEffect(() => {
    const element = panel.current
    if (!element) return
    const frame = requestAnimationFrame(() => {
      element.focus({ preventScroll: true })
      element.scrollIntoView?.({ block: 'start' })
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const startTargeted = () => {
    if (!type) return
    const pool = trainingPool(shuffled(records), report, type, practiced)
    onStart(pool.slice(0, count))
  }

  return (
    <section ref={panel} tabIndex={-1} id={`diagnosis-${chapter.id}`} aria-label={`${chapter.title} 章节诊断`} className="glass-well mt-2 grid min-w-0 scroll-mt-56 gap-4 sm:scroll-mt-36 rounded-2xl p-4 text-sm text-slate-700 tabular-nums sm:p-5 lg:grid-cols-2 lg:gap-x-8">
      <DiagnosisSummary report={report} total={records.length} />
      {report.graded > 0 && <AiChapterAdvice subject={subject} chapter={chapter.title} report={report} stems={missed.map(record => record.question.stem)} />}
      <div className="grid min-w-0 content-start gap-3 lg:border-l lg:border-slate-300/70 lg:pl-8">
        <div>
          <h4 className="font-bold text-violet-950">{report.weakest ? `${QUESTION_TYPE_LABELS[report.weakest]}失分最多 · ${report.types[report.weakest].lost} 分` : '章节自测'}</h4>
          <p className="mt-1 leading-6">{report.repeated.size > 0 && `本章有 ${report.repeated.size} 题连续两次未拿满分。`}{advice(report)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {type && <label className="grid gap-1 font-semibold sm:flex sm:items-center sm:gap-2">补练题型
            <select className="glass-input min-h-11 rounded-xl border px-3" value={type} onChange={event => setChoice(QUESTION_TYPES.find(item => item === event.target.value) ?? null)} disabled={disabled}>
              {QUESTION_TYPES.filter(item => report.types[item].lost).map(item => <option key={item} value={item}>{QUESTION_TYPE_LABELS[item]}</option>)}
            </select>
          </label>}
          <label className="grid gap-1 font-semibold sm:flex sm:items-center sm:gap-2">训练题量
            <select className="glass-input min-h-11 rounded-xl border px-3" value={count} onChange={event => setCount(Number(event.target.value))} disabled={disabled}>
              {[5, 10, 20].map(size => <option key={size} value={size}>{size} 题</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          {type && <Button className="px-3" disabled={disabled || !available} onClick={startTargeted}>专项补弱 {Math.min(count, available)} 题</Button>}
          <Button className="px-3" variant={type ? 'secondary' : 'primary'} disabled={disabled} onClick={() => onStart(pickPracticeQuestions(records, count, practiced, 'random-selection'))}>章节自测 {Math.min(records.length, count)} 题</Button>
        </div>
        <p className="text-xs leading-5 text-slate-600">{type && '补弱先练反复错题，再练其他错题，不足时补同题型新题。'}自测优先抽本章新题。</p>
      </div>
      {missed.length > 0 && (
        <details className="lg:col-span-2">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-violet-800">查看本章错题（{missed.length}）</summary>
          <ul className="grid gap-2">
            {missed.map(record => {
              const { id, type, stem } = record.question
              const issue = report.wrong.get(id)!
              return (
                <li key={id} className="flex min-w-0 items-center gap-3 border-t border-slate-200 pt-2">
                  <div className="min-w-0 flex-1">
                    <p className="mb-1 text-xs font-semibold text-violet-800">
                      {report.repeated.has(id) && '反复错题 · '}{QUESTION_TYPE_LABELS[type]} · 失 {issue.lost} 分{issue.mistake && ` · ${mistakeLabels[issue.mistake]}`}
                    </p>
                    <p className="line-clamp-2 wrap-anywhere">{stem}</p>
                  </div>
                  <Button className="shrink-0" variant="secondary" disabled={disabled} onClick={() => onStart([record])}>重练</Button>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </section>
  )
}

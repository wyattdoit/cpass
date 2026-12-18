import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import type { ChapterDiagnosisInput } from '@/data/supabase/chapter-diagnosis-api.ts'
import { chapterDiagnosisInput } from '@/data/supabase/chapter-diagnosis-api.ts'
import type { AiDiagnosis } from '@/data/supabase/chapter-diagnosis-api.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import type { ChapterReport } from './chapter-diagnostics.ts'

interface AdviceProps {
  subject: string
  chapter: string
  report: ChapterReport
  stems: readonly string[]
}

type State = { key: string; status: 'loading' | 'ready' | 'error'; result?: AiDiagnosis; message?: string }

export function AiChapterAdvice({ subject, chapter, report, stems }: AdviceProps) {
  const { requestAiDiagnosis } = useLearning()
  const input: ChapterDiagnosisInput = useMemo(() => chapterDiagnosisInput(subject, chapter, report, stems), [chapter, report, stems, subject])
  const fingerprint = JSON.stringify(input)
  const [state, setState] = useState<State>()
  const current = state?.key === fingerprint ? state : undefined

  async function generate() {
    if (!requestAiDiagnosis || current?.status === 'loading') return
    setState({ key: fingerprint, status: 'loading' })
    try {
      const result = await requestAiDiagnosis(input)
      setState({ key: fingerprint, status: 'ready', result })
    } catch (cause) {
      setState({ key: fingerprint, status: 'error', message: cause instanceof Error ? cause.message : '暂时无法生成建议。' })
    }
  }

  if (!requestAiDiagnosis) return <p className="text-xs text-slate-600">联网登录后，可用 AI 解读本章诊断。</p>
  return (
    <section aria-label="AI 学习建议" className="grid gap-2 border-t border-slate-200 pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" className="px-3" disabled={current?.status === 'loading'} aria-busy={current?.status === 'loading'} onClick={() => void generate()}>
          {current?.status === 'loading' ? '正在生成建议…' : current?.status === 'ready' ? '重新解读' : 'AI 解读本章'}
        </Button>
        <p className="min-w-0 flex-1 text-xs leading-5 text-slate-600">发送本章统计和最多 3 道错题题干，不发送作答内容。</p>
      </div>
      {current?.status === 'error' && <p role="alert" className="text-red-700">{current.message}</p>}
      {current?.status === 'ready' && current.result && (
        <div className="grid gap-2" aria-live="polite">
          <p className="font-semibold text-violet-950">{current.result.summary}</p>
          <ol className="grid list-decimal gap-1 pl-5">
            {current.result.steps.map(step => <li key={step}>{step}</li>)}
          </ol>
          <p className="text-xs text-slate-600">AI 建议仅供参考；掌握率和分数仍按你的实际作答计算。</p>
        </div>
      )}
    </section>
  )
}

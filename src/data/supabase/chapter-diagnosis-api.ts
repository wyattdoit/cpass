import { FunctionsHttpError } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { QUESTION_TYPES } from '@/domain/primitives.ts'
import type { ChapterReport } from '@/features/practice/chapter-diagnostics.ts'

const diagnosisSchema = z.object({
  summary: z.string().trim().min(1).max(240),
  steps: z.array(z.string().trim().min(1).max(100)).length(3),
})

export type AiDiagnosis = z.infer<typeof diagnosisSchema>
export type RequestAiDiagnosis = (input: ChapterDiagnosisInput) => Promise<AiDiagnosis>

export interface ChapterDiagnosisInput {
  subject: string
  chapter: string
  graded: number
  mastered: number
  pending: number
  repeated: number
  types: { type: typeof QUESTION_TYPES[number]; earned: number; possible: number }[]
  mistakes: ChapterReport['mistakes']
  examples: string[]
}

export function chapterDiagnosisInput(subject: string, chapter: string, report: ChapterReport, stems: readonly string[]): ChapterDiagnosisInput {
  return {
    subject, chapter, graded: report.graded, mastered: report.mastered,
    pending: report.pending, repeated: report.repeated.size,
    types: QUESTION_TYPES.filter(type => report.types[type].graded).map(type => ({
      type, earned: report.types[type].possible - report.types[type].lost, possible: report.types[type].possible,
    })),
    mistakes: report.mistakes,
    examples: stems.slice(0, 3).map(stem => stem.slice(0, 500)),
  }
}

export async function requestChapterDiagnosis(client: SupabaseClient, input: ChapterDiagnosisInput): Promise<AiDiagnosis> {
  if (!navigator.onLine) throw new Error('请联网后使用 AI 学习建议。')
  const { data, error } = await client.functions.invoke<unknown>('diagnose-chapter', { body: input, timeout: 40_000 })
  if (error instanceof FunctionsHttpError) {
    const response: Response = error.context
    if (response.status === 401) throw new Error('请重新登录后使用 AI 学习建议。')
    if (response.status === 404) throw new Error('AI 学习建议尚未部署，请先使用章节诊断。')
    const payload = z.object({ message: z.string().max(180) }).safeParse(await response.json().catch(() => null))
    if (payload.success) throw new Error(payload.data.message)
  }
  if (error) throw new Error('暂时无法生成 AI 学习建议，请稍后重试。')
  const result = diagnosisSchema.safeParse(data)
  if (!result.success) throw new Error('AI 学习建议格式无效，请重试。')
  return result.data
}

import { FunctionsHttpError } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import type { SubjectiveQuestion } from '@/domain/content.ts'

const resultSchema = z.object({
  rubric_results: z.array(z.object({
    rubric_id: z.string(),
    score: z.number().int().nonnegative(),
    reason: z.string().trim().min(1).max(300),
  })),
})

export type AiRubricResult = z.infer<typeof resultSchema>['rubric_results'][number]
export type RequestAiGrade = (question: SubjectiveQuestion, answer: string) => Promise<AiRubricResult[]>

const usageSchema = z.object({
  today_used: z.number().int().nonnegative(),
  total_used: z.number().int().nonnegative(),
})

export interface AiGradingUsage {
  todayUsed: number
  totalUsed: number
}

export async function getSubjectiveGradingUsage(client: SupabaseClient): Promise<AiGradingUsage> {
  const { data, error } = await client.rpc('get_subjective_grading_usage')
  const result = usageSchema.safeParse(data)
  if (error || !result.success) throw new Error('暂时无法读取 AI 使用次数。')
  return { todayUsed: result.data.today_used, totalUsed: result.data.total_used }
}

export async function requestSubjectiveGrade(client: SupabaseClient, question: SubjectiveQuestion, answer: string): Promise<AiRubricResult[]> {
  if (!navigator.onLine) throw new Error('请联网后使用 AI 批改。')

  const { data, error } = await client.functions.invoke<unknown>('grade-subjective', {
    body: { stem: question.stem, reference_answer: question.reference_answer, rubric: question.rubric, answer },
    timeout: 45_000,
  })
  if (error instanceof FunctionsHttpError) {
    const response: Response = error.context
    if (response.status === 401) throw new Error('请重新登录后使用 AI 批改。')
    if (response.status === 404) throw new Error('AI 批改服务尚未部署。')
    const payload = z.object({ message: z.string().max(160) }).safeParse(await response.json().catch(() => null))
    if (payload.success) throw new Error(payload.data.message)
  }
  if (error) throw new Error('暂时无法完成 AI 批改，请稍后重试或手动自评。')

  const result = resultSchema.safeParse(data)
  const maximums = new Map(question.rubric.map(({ id, score }) => [id, score]))
  if (!result.success) throw new Error('AI 批改结果无效，请重试或手动自评。')
  const scores = result.data.rubric_results
  if (scores.length !== maximums.size || new Set(scores.map(({ rubric_id }) => rubric_id)).size !== maximums.size
    || scores.some(({ rubric_id, score }) => score > (maximums.get(rubric_id) ?? -1))) {
    throw new Error('AI 批改结果无效，请重试或手动自评。')
  }
  return scores
}

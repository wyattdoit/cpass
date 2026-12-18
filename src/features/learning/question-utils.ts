import type { Bank, Question, QuestionVersionRecord, SubjectId } from '@/domain/content.ts'
import type { AttemptAnswer, Plan } from '@/domain/events.ts'
import type { Projection } from '@/domain/projection.ts'
import type { SessionQuestionDefinition } from '@/data/local/session-service.ts'

export const QUESTION_TYPE_LABELS = {
  single_choice: '单选题',
  multiple_choice: '多选题',
  subjective: '主观题',
} as const

export const SUBJECT_LABELS: Record<SubjectId, string> = {
  accounting: '会计',
  auditing: '审计',
  economic_law: '经济法',
  financial_management: '财务成本管理',
  strategy: '公司战略与风险管理',
  taxation: '税法',
}

export const DEFAULT_PLAN_ID = '00000000-0000-4000-8000-000000000001'

export function formatDuration(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000)
  if (minutes < 60) return `${minutes} 分钟`
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

export function formatPercent(value: number | null): string {
  return value === null ? '暂无数据' : `${Math.round(value * 100)}%`
}

export function today(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export function examCountdown(examDate: string, currentDate: string): string {
  const days = Math.round((Date.parse(`${examDate}T00:00:00Z`) - Date.parse(`${currentDate}T00:00:00Z`)) / 86_400_000)
  if (days > 0) return `距离考试还有 ${days} 天`
  if (days === 0) return '今天是目标考试日'
  return `目标考试日已过 ${-days} 天`
}

export function latestPlan(projection: Projection | null): Plan | null {
  const plans = Object.values(projection?.plans ?? {})
  return plans.sort((left, right) => right.plan_version - left.plan_version)[0] ?? null
}

export function recordForQuestion(bank: Bank, questionId: string, version?: number): QuestionVersionRecord | null {
  return bank.questions.find((record) => record.question.id === questionId && (version === undefined || record.question.version === version)) ?? null
}

export function recordsForSession(bank: Bank, questions: readonly { question_id: string; version: number; content_hash: string }[]): QuestionVersionRecord[] {
  return questions.map((saved) => {
    const record = recordForQuestion(bank, saved.question_id, saved.version)
    if (!record || record.content_hash !== saved.content_hash) throw new Error(`题库归档缺少题目 ${saved.question_id}`)
    return record
  })
}

export function sessionDefinitions(records: readonly QuestionVersionRecord[]): SessionQuestionDefinition[] {
  return records.map(({ question, content_hash }) => ({
    question_id: question.id,
    version: question.version,
    content_hash,
    question_type: question.type,
    chapter_id: question.chapter_id,
    max_score: question.max_score,
    correct_answer: question.type === 'subjective' ? undefined : question.answer,
  }))
}

export function emptyAnswer(question: Question): AttemptAnswer | { text: '' } | null {
  if (question.type === 'multiple_choice') return null
  if (question.type === 'subjective') return { text: '' }
  return null
}

export function isAnswered(answer: AttemptAnswer | { text: '' } | null | undefined): boolean {
  if (!answer) return false
  if ('selected_options' in answer) return answer.selected_options.length > 0
  if ('selected_option' in answer) return answer.selected_option.length > 0
  return answer.text.trim().length > 0
}

export const MIN_MULTIPLE_CHOICE_SELECTIONS = 2

export function isMultipleChoiceComplete(answer: AttemptAnswer | { text: '' } | null | undefined): boolean {
  return Boolean(answer && 'selected_options' in answer && answer.selected_options.length >= MIN_MULTIPLE_CHOICE_SELECTIONS)
}

export function toggleMultipleChoice(answer: AttemptAnswer | { text: '' } | null, optionId: string): AttemptAnswer | null {
  const selected = answer && 'selected_options' in answer ? answer.selected_options : []
  const next = selected.includes(optionId) ? selected.filter((id) => id !== optionId) : [...selected, optionId]
  return next.length > 0 ? { selected_options: next } : null
}

export function optionLetter(index: number): string {
  return String.fromCharCode(65 + index)
}

function choiceLetters(question: Exclude<Question, { type: 'subjective' }>, ids: readonly string[]): string {
  return question.options.flatMap((option, index) => ids.includes(option.id) ? [optionLetter(index)] : []).join('、')
}

export function answerText(answer: AttemptAnswer | { text: '' } | null | undefined, question: Question): string {
  if (!answer) return '未作答'
  if ('text' in answer) return answer.text || '未作答'
  if (question.type === 'subjective') return '未作答'
  const ids = 'selected_option' in answer ? [answer.selected_option] : answer.selected_options
  return choiceLetters(question, ids) || '未作答'
}

export function correctChoiceIds(question: Exclude<Question, { type: 'subjective' }>): readonly string[] {
  return question.type === 'single_choice' ? [question.answer] : question.answer
}

export function correctAnswerLetters(question: Exclude<Question, { type: 'subjective' }>): string {
  return choiceLetters(question, correctChoiceIds(question))
}

export function shuffled<T>(items: readonly T[]): T[] {
  const output = [...items]
  for (let index = output.length - 1; index > 0; index -= 1) {
    const random = globalThis.crypto.getRandomValues(new Uint32Array(1))[0] ?? 0
    const target = random % (index + 1)
    const value = output[index] as T
    output[index] = output[target] as T
    output[target] = value
  }
  return output
}

import { z } from 'zod'

import { StudyEventSchema } from './events.ts'
import { ContentHashSchema, MAX_EVENT_UTF8_BYTES, MAX_SESSION_QUESTIONS, MAX_SUBJECTIVE_ANSWER_CODE_POINTS, QUESTION_TYPES, QuestionTypeSchema, SUBJECT_IDS, SubjectIdSchema, UuidSchema } from './primitives.ts'

export { ContentHashSchema, MAX_EVENT_UTF8_BYTES, MAX_SESSION_QUESTIONS, MAX_SUBJECTIVE_ANSWER_CODE_POINTS, QUESTION_TYPES, QuestionTypeSchema, SUBJECT_IDS, SubjectIdSchema, UuidSchema }
export type SubjectId = (typeof SUBJECT_IDS)[number]
export type QuestionType = (typeof QUESTION_TYPES)[number]

export const SCHEMA_VERSION = 1 as const

export const TermSchema = z
  .object({
    id: UuidSchema,
    zh: z.string().min(1),
    en: z.string().min(1),
    abbr: z.string().optional(),
    note: z.string().optional(),
  })
  .strict()

export const SourceSchema = z
  .object({
    kind: z.literal('original_example'),
    label: z.string().min(1),
    year: z.number().int().positive().optional(),
    page: z.string().optional(),
  })
  .strict()

export const OptionSchema = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
  })
  .strict()

const questionMeta = {
  id: UuidSchema,
  version: z.number().int().positive(),
  subject_id: SubjectIdSchema,
  chapter_id: UuidSchema,
  difficulty: z.number().int().min(1).max(5),
  tags: z.array(z.string().min(1)),
  stem: z.string().min(1),
  term_ids: z.array(UuidSchema),
  source: SourceSchema,
  assets: z.array(z.string().min(1)),
  max_score: z.number().int().positive(),
}

export const SingleChoiceQuestionSchema = z
  .object({
    ...questionMeta,
    type: z.literal('single_choice'),
    options: z.array(OptionSchema).min(2).max(12),
    answer: z.string().min(1),
    analysis: z.string().min(1),
  })
  .strict()

export const MultipleChoiceQuestionSchema = z
  .object({
    ...questionMeta,
    type: z.literal('multiple_choice'),
    options: z.array(OptionSchema).min(2).max(12),
    answer: z.array(z.string().min(1)).min(1),
    analysis: z.string().min(1),
  })
  .strict()

export const RubricItemSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().min(1),
    score: z.number().int().positive(),
  })
  .strict()

export const SubjectiveQuestionSchema = z
  .object({
    ...questionMeta,
    type: z.literal('subjective'),
    reference_answer: z.string().min(1),
    rubric: z.array(RubricItemSchema).min(1),
  })
  .strict()

export const QuestionSchema = z.discriminatedUnion('type', [
  SingleChoiceQuestionSchema,
  MultipleChoiceQuestionSchema,
  SubjectiveQuestionSchema,
])

export const ChapterMetaSchema = z
  .object({
    id: UuidSchema,
    subject_id: SubjectIdSchema,
    title: z.string().min(1),
    order: z.number().int().positive(),
    description: z.string().min(1),
  })
  .strict()

export const ChapterSourceSchema = z
  .object({
    id: UuidSchema,
    subject_id: SubjectIdSchema,
    title: z.string().min(1),
    order: z.number().int().positive(),
    description: z.string().min(1),
    questions: z.array(QuestionSchema).min(1),
  })
  .strict()

export const SubjectFileSchema = z
  .object({
    id: SubjectIdSchema,
    name: z.string().min(1),
    english_name: z.string().min(1),
    description: z.string().min(1),
    chapter_ids: z.array(UuidSchema).min(1),
    terms: z.array(TermSchema).min(1),
  })
  .strict()

export const ExamConfigSchema = z
  .object({
    exam_id: UuidSchema,
    subject_id: SubjectIdSchema,
    title: z.string().min(1),
    exam_year: z.number().int().positive(),
    config_version: z.number().int().positive(),
    duration_minutes: z.number().int().positive(),
    total_score: z.number().int().positive(),
    pass_score: z.number().int().nonnegative(),
    allow_return: z.boolean(),
    show_analysis_after_submit: z.boolean(),
    question_ids: z.array(UuidSchema).min(1),
  })
  .strict()
  .refine((exam) => exam.pass_score <= exam.total_score, {
    message: '合格分不得大于总分',
  })

export const QuestionVersionRecordSchema = z
  .object({
    content_hash: ContentHashSchema,
    question: QuestionSchema,
  })
  .strict()

export const QuestionSummarySchema = z
  .object({
    id: UuidSchema,
    version: z.number().int().positive(),
    content_hash: ContentHashSchema,
    subject_id: SubjectIdSchema,
    chapter_id: UuidSchema,
    type: QuestionTypeSchema,
    max_score: z.number().int().positive(),
  })
  .strict()

export const SubjectSummarySchema = z
  .object({
    id: SubjectIdSchema,
    name: z.string().min(1),
    english_name: z.string().min(1),
    description: z.string().min(1),
    chapter_count: z.number().int().nonnegative(),
    question_count: z.number().int().nonnegative(),
    term_count: z.number().int().nonnegative(),
  })
  .strict()

export const ExamSummarySchema = z
  .object({
    exam_id: UuidSchema,
    subject_id: SubjectIdSchema,
    title: z.string().min(1),
    exam_year: z.number().int().positive(),
    config_version: z.number().int().positive(),
    duration_minutes: z.number().int().positive(),
    total_score: z.number().int().positive(),
    pass_score: z.number().int().nonnegative(),
    question_count: z.number().int().nonnegative(),
  })
  .strict()

export const ManifestTotalsSchema = z
  .object({
    subjects: z.number().int().nonnegative(),
    chapters: z.number().int().nonnegative(),
    questions: z.number().int().nonnegative(),
    exams: z.number().int().nonnegative(),
  })
  .strict()

export const ManifestFilesSchema = z
  .object({
    bank: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, '必须是不含路径分隔符的安全单文件名'),
  })
  .strict()

export const ManifestSchema = z
  .object({
    schema_version: z.literal(SCHEMA_VERSION),
    release: ContentHashSchema,
    totals: ManifestTotalsSchema,
    subjects: z.array(SubjectSummarySchema),
    questions: z.array(QuestionSummarySchema),
    exams: z.array(ExamSummarySchema),
    files: ManifestFilesSchema,
  })
  .strict()

export const BankSchema = z
  .object({
    schema_version: z.literal(SCHEMA_VERSION),
    release: ContentHashSchema,
    subjects: z.array(SubjectFileSchema),
    chapters: z.array(ChapterMetaSchema),
    questions: z.array(QuestionVersionRecordSchema),
    exams: z.array(ExamConfigSchema),
  })
  .strict()

export type Term = z.infer<typeof TermSchema>
export type Source = z.infer<typeof SourceSchema>
export type Option = z.infer<typeof OptionSchema>
export type SingleChoiceQuestion = z.infer<typeof SingleChoiceQuestionSchema>
export type MultipleChoiceQuestion = z.infer<typeof MultipleChoiceQuestionSchema>
export type SubjectiveQuestion = z.infer<typeof SubjectiveQuestionSchema>
export type Question = z.infer<typeof QuestionSchema>
export type ChapterMeta = z.infer<typeof ChapterMetaSchema>
export type ChapterSource = z.infer<typeof ChapterSourceSchema>
export type SubjectFile = z.infer<typeof SubjectFileSchema>
export type ExamConfig = z.infer<typeof ExamConfigSchema>
export type QuestionVersionRecord = z.infer<typeof QuestionVersionRecordSchema>
export type QuestionSummary = z.infer<typeof QuestionSummarySchema>
export type SubjectSummary = z.infer<typeof SubjectSummarySchema>
export type ExamSummary = z.infer<typeof ExamSummarySchema>
export type ManifestTotals = z.infer<typeof ManifestTotalsSchema>
export type Manifest = z.infer<typeof ManifestSchema>
export type Bank = z.infer<typeof BankSchema>

export interface ContentBundle {
  subjects: SubjectFile[]
  chapters: ChapterSource[]
  exams: ExamConfig[]
}

export interface ContentIssue {
  code: string
  message: string
}

export function countUnicodeCodePoints(value: string): number {
  return Array.from(value).length
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export function repeatCodePoints(codePoint: string, count: number): string {
  return Array.from({ length: count }, () => codePoint).join('')
}

export type SessionEventKind = 'checkpointed' | 'finalized'

export interface SessionLimitRequest {
  questionCount: number
  answerCodePoints: number
  answerCodePoint?: string
  kind?: SessionEventKind
}

export interface SessionLimitResult {
  ok: boolean
  code?: string
  message?: string
  byteLength?: number
}

const sessionUuid = '00000000-0000-4000-8000-000000000000'

export function buildSyntheticSessionEvent(request: SessionLimitRequest): string {
  const answerCodePoint = request.answerCodePoint ?? '题'
  const answer = repeatCodePoints(answerCodePoint, request.answerCodePoints)
  const questions = Array.from({ length: request.questionCount }, (_, index) => {
    const suffix = String(index + 1).padStart(12, '0')
    return {
      question_id: `00000000-0000-4000-8000-${suffix}`,
      version: 1,
      content_hash: '0'.repeat(64),
      duration_ms: 0,
      ...(request.kind === 'finalized'
        ? { answer: { status: 'answered', attempt_id: `20000000-0000-4000-8000-${suffix}`, answer: { text: answer } } }
        : { draft: answer.length === 0 ? { text: '' } : { text: answer } }),
    }
  })

  const event = {
    user_id: sessionUuid,
    event_id: sessionUuid,
    event_hash: '0'.repeat(64),
    event_type: request.kind === 'checkpointed' ? 'session.checkpointed' : 'session.finalized',
    aggregate_id: sessionUuid,
    payload: {
      bank_release: '0'.repeat(64),
      subject_id: 'accounting',
      mode: 'practice',
      exam_id: null,
      config_version: null,
      questions,
      position: 0,
      ...(request.kind === 'checkpointed'
        ? { checkpoint_client_at: '2026-12-01T00:00:00.000Z', remaining_ms: 3_600_000 }
        : { final_reason: 'manual', final_at: '2026-12-01T00:00:00.000Z' }),
    },
    schema_version: 1,
    device_id: sessionUuid,
    client_at: '2026-12-01T00:00:00.000Z',
  }

  StudyEventSchema.parse(event)
  return stableStringify(event)
}

export function validateSyntheticSessionLimit(request: SessionLimitRequest): SessionLimitResult {
  if (!Number.isInteger(request.questionCount) || request.questionCount < 1) {
    return { ok: false, code: 'invalid_question_count', message: '题量必须为正整数' }
  }
  if (request.questionCount > MAX_SESSION_QUESTIONS) {
    return {
      ok: false,
      code: 'too_many_questions',
      message: `单场会话最多 ${MAX_SESSION_QUESTIONS} 题，当前为 ${request.questionCount} 题`,
    }
  }
  if (!Number.isInteger(request.answerCodePoints) || request.answerCodePoints < 0) {
    return { ok: false, code: 'invalid_answer_length', message: '答案长度必须为非负整数' }
  }
  if (request.answerCodePoints > MAX_SUBJECTIVE_ANSWER_CODE_POINTS) {
    return {
      ok: false,
      code: 'answer_too_long',
      message: `主观题单题答案最多 ${MAX_SUBJECTIVE_ANSWER_CODE_POINTS} 个 Unicode 字符，当前为 ${request.answerCodePoints}`,
    }
  }

  const serialized = buildSyntheticSessionEvent(request)
  const byteLength = utf8ByteLength(serialized)
  if (byteLength > MAX_EVENT_UTF8_BYTES) {
    return {
      ok: false,
      code: 'event_too_large',
      message: `完整序列化事件超过 ${MAX_EVENT_UTF8_BYTES} 字节：${byteLength} 字节`,
      byteLength,
    }
  }

  return { ok: true, byteLength }
}

export function isValidSelfScore(maxScore: number, score: number): boolean {
  return Number.isInteger(score) && score >= 0 && score <= maxScore
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

export function isSafeRelativeAssetPath(value: string): boolean {
  if (!value || value.trim() !== value || value.startsWith('/')) {
    return false
  }
  if (value.includes('\\')) {
    return false
  }
  const parts = value.split('/')
  return parts.every((part) => part !== '' && part !== '.' && part !== '..')
}

export function isSafeBankFileName(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
}

export function canonicalizeMultipleChoiceAnswer(answer: readonly string[]): string[] {
  return [...answer].sort(compareCodeUnits)
}

export function canonicalizeTermIds(termIds: readonly string[]): string[] {
  return [...termIds].sort(compareCodeUnits)
}

/**
 * 用于生成内容哈希的规范化。注意 tags 与 assets 的顺序具有语义，因此不排序；
 * 多选题答案与 term_ids 顺序无语义，按 Unicode code unit 排序以保持跨运行稳定。
 */
export function canonicalizeQuestion<T extends Question>(question: T): T {
  if (question.type === 'multiple_choice') {
    return {
      ...question,
      answer: canonicalizeMultipleChoiceAnswer(question.answer),
      term_ids: canonicalizeTermIds(question.term_ids),
    } as T
  }

  return {
    ...question,
    term_ids: canonicalizeTermIds(question.term_ids),
  } as T
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value))
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep)
  }

  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.keys(record)
      .sort(compareCodeUnits)
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = sortKeysDeep(record[key])
        return acc
      }, {})
  }

  return value
}

export function validateContentBundle(bundle: ContentBundle): ContentIssue[] {
  const issues: ContentIssue[] = []

  const subjectIds = new Set(bundle.subjects.map((subject) => subject.id))
  if (subjectIds.size !== bundle.subjects.length) {
    issues.push({ code: 'duplicate_subject_id', message: '科目 ID 必须唯一' })
  }

  const chapters = bundle.chapters
  const chapterById = new Map(chapters.map((chapter) => [chapter.id, chapter]))
  if (chapterById.size !== chapters.length) {
    issues.push({ code: 'duplicate_chapter_id', message: '章节 ID 必须全局唯一' })
  }

  const allUuids = new Map<string, string>()
  for (const subject of bundle.subjects) {
    for (const term of subject.terms) {
      const existing = allUuids.get(term.id)
      if (existing) {
        issues.push({ code: 'duplicate_uuid', message: `术语 UUID ${term.id} 与 ${existing} 冲突，必须全局唯一` })
      } else {
        allUuids.set(term.id, '术语')
      }
    }
  }
  for (const chapter of chapters) {
    const existing = allUuids.get(chapter.id)
    if (existing) {
      issues.push({ code: 'duplicate_uuid', message: `章节 UUID ${chapter.id} 与 ${existing} 冲突，必须全局唯一` })
    } else {
      allUuids.set(chapter.id, '章节')
    }
  }
  const questions = chapters.flatMap((chapter) => chapter.questions)
  for (const question of questions) {
    const existing = allUuids.get(question.id)
    if (existing) {
      issues.push({ code: 'duplicate_uuid', message: `题目 UUID ${question.id} 与 ${existing} 冲突，必须全局唯一` })
    } else {
      allUuids.set(question.id, '题目')
    }
  }
  for (const exam of bundle.exams) {
    const existing = allUuids.get(exam.exam_id)
    if (existing) {
      issues.push({ code: 'duplicate_uuid', message: `试卷 UUID ${exam.exam_id} 与 ${existing} 冲突，必须全局唯一` })
    } else {
      allUuids.set(exam.exam_id, '试卷')
    }
  }

  const questionById = new Map(questions.map((question) => [question.id, question]))

  for (const subject of bundle.subjects) {
    const subjectChapterIds = new Set(subject.chapter_ids)
    if (subjectChapterIds.size !== subject.chapter_ids.length) {
      issues.push({ code: 'duplicate_chapter_reference', message: `科目 ${subject.id} 的 chapter_ids 不得重复` })
    }

    const subjectChapters = chapters.filter((chapter) => chapter.subject_id === subject.id)
    const registeredChapterIds = new Set(subjectChapters.map((chapter) => chapter.id))
    if (registeredChapterIds.size !== subject.chapter_ids.length || [...registeredChapterIds].some((id) => !subjectChapterIds.has(id))) {
      issues.push({
        code: 'chapter_reference_mismatch',
        message: `科目 ${subject.id} 的 chapter_ids 必须与实际章节文件一致`,
      })
    }

    const termIds = new Set(subject.terms.map((term) => term.id))
    if (termIds.size !== subject.terms.length) {
      issues.push({ code: 'duplicate_term_id', message: `科目 ${subject.id} 的术语 ID 必须唯一` })
    }

    let singleCount = 0
    let multipleCount = 0
    let subjectiveCount = 0

    for (const chapter of chapters.filter((item) => item.subject_id === subject.id)) {
      for (const question of chapter.questions) {
        if (question.subject_id !== subject.id) {
          issues.push({
            code: 'question_subject_mismatch',
            message: `题目 ${question.id} 的 subject_id 与其章节所属科目不一致`,
          })
        }
        if (question.chapter_id !== chapter.id) {
          issues.push({
            code: 'question_chapter_mismatch',
            message: `题目 ${question.id} 的 chapter_id 与其所在章节不一致`,
          })
        }
        for (const termId of question.term_ids) {
          if (!termIds.has(termId)) {
            issues.push({
              code: 'unknown_term_reference',
              message: `题目 ${question.id} 引用了未定义术语 ${termId}（科目 ${subject.id}）`,
            })
          }
        }

        if (question.type === 'single_choice') {
          singleCount += 1
          validateObjectiveOptions(question, issues)
        } else if (question.type === 'multiple_choice') {
          multipleCount += 1
          validateObjectiveOptions(question, issues)
          if (question.answer.length !== new Set(question.answer).size) {
            issues.push({ code: 'duplicate_answer_option', message: `多选题 ${question.id} 的答案选项不得重复` })
          }
        } else {
          subjectiveCount += 1
          const rubricTotal = question.rubric.reduce((sum, item) => sum + item.score, 0)
          if (rubricTotal !== question.max_score) {
            issues.push({
              code: 'rubric_total_mismatch',
              message: `主观题 ${question.id} 评分点合计 ${rubricTotal} 不等于 max_score ${question.max_score}`,
            })
          }
          const rubricIds = new Set(question.rubric.map((item) => item.id))
          if (rubricIds.size !== question.rubric.length) {
            issues.push({ code: 'duplicate_rubric_id', message: `主观题 ${question.id} 的评分点 ID 必须唯一` })
          }
        }
      }
    }

    if (singleCount < 1 || multipleCount < 1 || subjectiveCount < 1) {
      issues.push({
        code: 'missing_question_type',
        message: `科目 ${subject.id} 必须至少包含单选、多选和主观题各一题，当前为单选 ${singleCount}、多选 ${multipleCount}、主观 ${subjectiveCount}`,
      })
    }
  }

  const chapterSubjects = new Set(chapters.map((chapter) => chapter.subject_id))
  for (const chapter of chapters) {
    if (!subjectIds.has(chapter.subject_id)) {
      issues.push({ code: 'unknown_subject_reference', message: `章节 ${chapter.id} 引用了未定义科目 ${chapter.subject_id}` })
    }
  }
  if (chapterSubjects.size !== subjectIds.size) {
    issues.push({ code: 'missing_subject_chapter', message: '每个科目都必须至少包含一个章节' })
  }

  const examIds = new Set(bundle.exams.map((exam) => exam.exam_id))
  if (examIds.size !== bundle.exams.length) {
    issues.push({ code: 'duplicate_exam_id', message: '试卷 exam_id 必须唯一' })
  }

  for (const exam of bundle.exams) {
    if (!subjectIds.has(exam.subject_id)) {
      issues.push({ code: 'unknown_exam_subject', message: `试卷 ${exam.exam_id} 引用了未定义科目 ${exam.subject_id}` })
    }

    const questionIdSet = new Set(exam.question_ids)
    if (questionIdSet.size !== exam.question_ids.length) {
      issues.push({ code: 'duplicate_exam_question', message: `试卷 ${exam.exam_id} 不得重复引用同一道题` })
    }

    let totalScore = 0
    for (const questionId of exam.question_ids) {
      const question = questionById.get(questionId)
      if (!question) {
        issues.push({ code: 'unknown_exam_question', message: `试卷 ${exam.exam_id} 引用了未定义题目 ${questionId}` })
        continue
      }
      if (question.subject_id !== exam.subject_id) {
        issues.push({ code: 'exam_subject_mismatch', message: `试卷 ${exam.exam_id} 引用了其他科目的题目 ${questionId}` })
      }
      totalScore += question.max_score
    }

    if (totalScore !== exam.total_score) {
      issues.push({
        code: 'exam_total_score_mismatch',
        message: `试卷 ${exam.exam_id} 题目分值合计 ${totalScore} 不等于 total_score ${exam.total_score}`,
      })
    }
    if (exam.pass_score > exam.total_score) {
      issues.push({ code: 'exam_pass_score_invalid', message: `试卷 ${exam.exam_id} 的合格分不得大于总分` })
    }
    if (exam.duration_minutes <= 0) {
      issues.push({ code: 'exam_duration_invalid', message: `试卷 ${exam.exam_id} 的时长必须为正数` })
    }
  }

  return issues
}

function validateObjectiveOptions(question: SingleChoiceQuestion | MultipleChoiceQuestion, issues: ContentIssue[]): void {
  const optionIds = new Set(question.options.map((option) => option.id))
  if (optionIds.size !== question.options.length) {
    issues.push({ code: 'duplicate_option_id', message: `题目 ${question.id} 的选项 ID 必须唯一` })
  }

  if (question.type === 'single_choice') {
    if (!optionIds.has(question.answer)) {
      issues.push({ code: 'unknown_answer_option', message: `单选题 ${question.id} 的答案必须引用已定义选项` })
    }
  } else {
    for (const answerId of question.answer) {
      if (!optionIds.has(answerId)) {
        issues.push({ code: 'unknown_answer_option', message: `多选题 ${question.id} 的答案必须引用已定义选项` })
      }
    }
  }
}
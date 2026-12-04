import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { StudyEventSchema } from '@/domain/events'
import { buildSyntheticSessionEvent, validateSyntheticSessionLimit } from '@/domain/session-limits'

import {
  ChapterSourceSchema,
  ExamConfigSchema,
  ManifestSchema,
  QuestionSchema,
  SubjectFileSchema,
  SUBJECT_IDS,
  canonicalizeMultipleChoiceAnswer,
  countUnicodeCodePoints,
  isSafeBankFileName,
  isSafeRelativeAssetPath,
  isValidSelfScore,
  repeatCodePoints,
  utf8ByteLength,
  validateContentBundle,
} from '@/domain/content'
import type {
  ChapterSource,
  ContentBundle,
  ExamConfig,
  Manifest,
  MultipleChoiceQuestion,
  SingleChoiceQuestion,
  SubjectiveQuestion,
  SubjectFile,
} from '@/domain/content'
import {
  bankUrl,
  manifestUrl,
  parseBank,
  parseManifest,
  validateBank,
  validateManifest,
} from '@/data/questions/release'

const contentRoot = join(process.cwd(), 'content')

function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(join(process.cwd(), relativePath), 'utf8')) as unknown
}

function loadSourceBundle(): ContentBundle {
  const subjects = SUBJECT_IDS.map((subjectId) =>
    SubjectFileSchema.parse(readJson(`content/subjects/${subjectId}.json`)),
  )

  const chapters: ChapterSource[] = []
  for (const subject of subjects) {
    const chapterDir = join(contentRoot, 'subjects', subject.id, 'chapters')
    const files = (existsSync(chapterDir) ? readdirSync(chapterDir) : [])
      .filter((file) => file.endsWith('.json'))
      .sort()
    for (const file of files) {
      chapters.push(ChapterSourceSchema.parse(readJson(`content/subjects/${subject.id}/chapters/${file}`)))
    }
  }

  const examsDir = join(contentRoot, 'exams')
  const exams = (existsSync(examsDir) ? readdirSync(examsDir) : [])
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => ExamConfigSchema.parse(readJson(`content/exams/${file}`)))

  return { subjects, chapters, exams }
}

const validChapterId = '00000000-0000-4000-8000-000000000001'
const validTermId = '00000000-0000-4000-8000-000000000002'
const validQuestionId = '00000000-0000-4000-8000-000000000003'

function subjectFile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'accounting',
    name: '会计',
    english_name: 'Accounting',
    description: '示例科目',
    chapter_ids: [validChapterId],
    terms: [
      {
        id: validTermId,
        zh: '固定资产',
        en: 'Fixed Assets',
      },
    ],
    ...overrides,
  }
}

function singleQuestion(overrides: Record<string, unknown> = {}): SingleChoiceQuestion {
  return {
    id: validQuestionId,
    version: 1,
    subject_id: 'accounting',
    chapter_id: validChapterId,
    type: 'single_choice',
    difficulty: 2,
    tags: ['示例'],
    stem: '示例题干',
    term_ids: [validTermId],
    source: { kind: 'original_example', label: '原创示例题（非官方真题）' },
    assets: [],
    max_score: 2,
    options: [
      { id: 'A', text: '选项 A' },
      { id: 'B', text: '选项 B' },
    ],
    answer: 'A',
    analysis: '示例解析',
    ...overrides,
  } as SingleChoiceQuestion
}

function multipleQuestion(overrides: Record<string, unknown> = {}): MultipleChoiceQuestion {
  return {
    id: '00000000-0000-4000-8000-000000000004',
    version: 1,
    subject_id: 'accounting',
    chapter_id: validChapterId,
    type: 'multiple_choice',
    difficulty: 2,
    tags: ['示例'],
    stem: '示例多选题干',
    term_ids: [validTermId],
    source: { kind: 'original_example', label: '原创示例题（非官方真题）' },
    assets: [],
    max_score: 2,
    options: [
      { id: 'A', text: '选项 A' },
      { id: 'B', text: '选项 B' },
      { id: 'C', text: '选项 C' },
    ],
    answer: ['A', 'C'],
    analysis: '示例解析',
    ...overrides,
  } as MultipleChoiceQuestion
}

function subjectiveQuestion(overrides: Record<string, unknown> = {}): SubjectiveQuestion {
  return {
    id: '00000000-0000-4000-8000-000000000005',
    version: 1,
    subject_id: 'accounting',
    chapter_id: validChapterId,
    type: 'subjective',
    difficulty: 3,
    tags: ['示例'],
    stem: '示例主观题干',
    term_ids: [validTermId],
    source: { kind: 'original_example', label: '原创示例题（非官方真题）' },
    assets: [],
    max_score: 6,
    reference_answer: '示例参考答案',
    rubric: [
      { id: 'r1', description: '评分点 1', score: 3 },
      { id: 'r2', description: '评分点 2', score: 3 },
    ],
    ...overrides,
  } as SubjectiveQuestion
}

function validBundle(overrides: Partial<ContentBundle> = {}): ContentBundle {
  const chapter: ChapterSource = {
    id: validChapterId,
    subject_id: 'accounting',
    title: '示例章节',
    order: 1,
    description: '示例章节描述',
    questions: [singleQuestion(), multipleQuestion(), subjectiveQuestion()],
  }

  return {
    subjects: [SubjectFileSchema.parse(subjectFile()) as SubjectFile],
    chapters: [chapter],
    exams: [],
    ...overrides,
  }
}

describe('内容 Zod Schema', () => {
  it('拒绝科目文件中的未知字段', () => {
    const result = SubjectFileSchema.safeParse(subjectFile({ unexpected: true }))
    expect(result.success).toBe(false)
  })

  it('拒绝无法核实的官方真题来源类型', () => {
    const result = QuestionSchema.safeParse(singleQuestion({ source: { kind: 'official', label: '官方真题' } }))
    expect(result.success).toBe(false)
  })

  it('拒绝非法 UUID、空题干和题型不匹配', () => {
    expect(QuestionSchema.safeParse(singleQuestion({ id: 'not-a-uuid' })).success).toBe(false)
    expect(QuestionSchema.safeParse(singleQuestion({ stem: '' })).success).toBe(false)
    expect(QuestionSchema.safeParse(singleQuestion({ answer: ['A'] })).success).toBe(false)
  })

  it('拒绝主观题评分点总分不等于 max_score 的样本模板', () => {
    const bad = subjectiveQuestion({
      rubric: [
        { id: 'r1', description: '评分点 1', score: 1 },
        { id: 'r2', description: '评分点 2', score: 1 },
      ],
      max_score: 6,
    })
    const bundle = validBundle({
      chapters: [
        {
          id: validChapterId,
          subject_id: 'accounting',
          title: '示例章节',
          order: 1,
          description: '示例章节描述',
          questions: [singleQuestion(), multipleQuestion(), bad],
        },
      ],
    })
    const issues = validateContentBundle(bundle)
    expect(issues.some((issue) => issue.code === 'rubric_total_mismatch')).toBe(true)
  })
})

describe('六科源内容', () => {
  const bundle = loadSourceBundle()
  const questions = bundle.chapters.flatMap((chapter) => chapter.questions)

  it('有本地资料的科目包含完整题型和来源，缺少资料的科目保留入口', () => {
    const expected = { accounting: 1043, auditing: 0, taxation: 635, economic_law: 765, financial_management: 582, strategy: 0 }
    for (const subject of bundle.subjects) {
      const subjectQuestions = questions.filter((question) => question.subject_id === subject.id)
      expect(subject.terms.length).toBeGreaterThan(0)
      expect(subjectQuestions).toHaveLength(expected[subject.id])
      if (subjectQuestions.length === 0) {
        expect(subject.chapter_ids).toHaveLength(0)
        continue
      }
      expect(new Set(subjectQuestions.map((question) => question.type))).toEqual(new Set(['single_choice', 'multiple_choice', 'subjective']))
      expect(subjectQuestions.every(({ source }) => source.kind === 'practice_material' && source.page && source.answer_page && source.question_number)).toBe(true)
    }
    expect(bundle.exams).toHaveLength(0)
  })

  it('合法内容通过完整校验', () => {
    expect(validateContentBundle(bundle)).toEqual([])
  })

  it('题目、章节、术语和试卷 UUID 全局唯一', () => {
    const allIds = [
      ...questions.map((question) => question.id),
      ...bundle.chapters.map((chapter) => chapter.id),
      ...bundle.subjects.flatMap((subject) => subject.terms.map((term) => term.id)),
      ...bundle.exams.map((exam) => exam.exam_id),
    ]
    expect(new Set(allIds).size).toBe(allIds.length)
  })

  it('题目分类与术语引用有效，资源路径实际存在', () => {
    const subjectTerms = new Map(bundle.subjects.map((subject) => [subject.id, new Set(subject.terms.map((term) => term.id))]))

    for (const question of questions) {
      expect(subjectTerms.has(question.subject_id)).toBe(true)
      const termIds = subjectTerms.get(question.subject_id)
      for (const termId of question.term_ids) {
        expect(termIds?.has(termId)).toBe(true)
      }

      for (const asset of question.assets) {
        expect(asset.startsWith('/')).toBe(false)
        expect(asset.split('/').includes('..')).toBe(false)
        expect(existsSync(join(contentRoot, ...asset.split('/')))).toBe(true)
      }
    }
  })

  it('客观题选项 ID 唯一，答案引用已定义选项', () => {
    for (const question of questions.filter((item): item is SingleChoiceQuestion | MultipleChoiceQuestion => item.type !== 'subjective')) {
      const optionIds = question.options.map((option) => option.id)
      expect(new Set(optionIds).size).toBe(optionIds.length)

      if (question.type === 'single_choice') {
        expect(optionIds).toContain(question.answer)
      } else {
        expect(question.answer.length).toBeGreaterThan(0)
        for (const answerId of question.answer) {
          expect(optionIds).toContain(answerId)
        }
      }
    }
  })

  it('多选题答案使用集合语义，不依赖选项顺序', () => {
    expect(canonicalizeMultipleChoiceAnswer(['B', 'A', 'C'])).toEqual(['A', 'B', 'C'])
    expect(canonicalizeMultipleChoiceAnswer(['A', 'B'])).toEqual(canonicalizeMultipleChoiceAnswer(['B', 'A']))
  })

  it('主观题评分点合计等于总分，自评分边界有效', () => {
    for (const question of questions.filter((item): item is SubjectiveQuestion => item.type === 'subjective')) {
      const total = question.rubric.reduce((sum, item) => sum + item.score, 0)
      expect(total).toBe(question.max_score)
      expect(isValidSelfScore(question.max_score, 0)).toBe(true)
      expect(isValidSelfScore(question.max_score, question.max_score)).toBe(true)
      expect(isValidSelfScore(question.max_score, question.max_score + 1)).toBe(false)
      expect(isValidSelfScore(question.max_score, -1)).toBe(false)
    }
  })

  it('试卷不重复引用题目，总分和时长一致', () => {
    const questionById = new Map(questions.map((question) => [question.id, question]))
    for (const exam of bundle.exams) {
      expect(exam.duration_minutes).toBeGreaterThan(0)
      expect(new Set(exam.question_ids).size).toBe(exam.question_ids.length)

      const total = exam.question_ids.reduce((sum, questionId) => {
        const question = questionById.get(questionId)
        expect(question).toBeDefined()
        return sum + (question?.max_score ?? 0)
      }, 0)
      expect(total).toBe(exam.total_score)
      expect(exam.pass_score).toBeLessThanOrEqual(exam.total_score)
    }
  })
})

describe('非法样本拒绝', () => {
  it('拒绝未知术语引用', () => {
    const bundle = validBundle({
      chapters: [
        {
          id: validChapterId,
          subject_id: 'accounting',
          title: '示例章节',
          order: 1,
          description: '示例章节描述',
          questions: [
            singleQuestion({ term_ids: ['00000000-0000-4000-8000-000000000099'] }),
            multipleQuestion(),
            subjectiveQuestion(),
          ],
        },
      ],
    })
    expect(validateContentBundle(bundle).some((issue) => issue.code === 'unknown_term_reference')).toBe(true)
  })

  it('拒绝未知选项答案', () => {
    const bundle = validBundle({
      chapters: [
        {
          id: validChapterId,
          subject_id: 'accounting',
          title: '示例章节',
          order: 1,
          description: '示例章节描述',
          questions: [
            singleQuestion({ answer: 'Z' }),
            multipleQuestion(),
            subjectiveQuestion(),
          ],
        },
      ],
    })
    expect(validateContentBundle(bundle).some((issue) => issue.code === 'unknown_answer_option')).toBe(true)
  })

  it('拒绝重复引用题目的试卷和总分不一致', () => {
    const exam: ExamConfig = {
      exam_id: '00000000-0000-4000-8000-000000000010',
      subject_id: 'accounting',
      title: '示例试卷',
      exam_year: 2024,
      config_version: 1,
      duration_minutes: 60,
      total_score: 10,
      pass_score: 6,
      allow_return: true,
      show_analysis_after_submit: true,
      question_ids: [validQuestionId, validQuestionId],
    }
    const bundle = validBundle({ exams: [exam] })
    const issues = validateContentBundle(bundle)
    expect(issues.some((issue) => issue.code === 'duplicate_exam_question')).toBe(true)

    const badScoreBundle = validBundle({
      exams: [{ ...exam, question_ids: [validQuestionId], total_score: 999 }],
    })
    expect(validateContentBundle(badScoreBundle).some((issue) => issue.code === 'exam_total_score_mismatch')).toBe(true)
  })
})

describe('会话序列化上限', () => {
  it('按 Unicode code point 统计中文字符，UTF-8 字节长度正确', () => {
    expect(countUnicodeCodePoints('会计')).toBe(2)
    expect(countUnicodeCodePoints('😀😀')).toBe(2)
    expect(utf8ByteLength('题')).toBe(3)
    expect(utf8ByteLength('😀')).toBe(4)
    expect(repeatCodePoints('题', 5000)).toHaveLength(5000)
  })

  it('100 道主观题、每题 5000 个中文或 emoji 字符的完整事件通过上限校验', () => {
    for (const kind of ['checkpointed', 'finalized'] as const) {
      for (const answerCodePoint of ['题', '😀']) {
        const result = validateSyntheticSessionLimit({
          questionCount: 100,
          answerCodePoints: 5000,
          answerCodePoint,
          kind,
        })
        expect(result.ok).toBe(true)
        expect(result.byteLength).toBeLessThanOrEqual(4 * 1024 * 1024)
      }
    }
  })

  it('binds the real 100-question final schema to final answers and rejects over-4MiB input', () => {
    const serialized = buildSyntheticSessionEvent({ questionCount: 100, answerCodePoints: 5000, answerCodePoint: '😀', kind: 'finalized' })
    const event = JSON.parse(serialized) as { payload: { questions: { answer: { answer: { text: string } } }[] } }
    expect(StudyEventSchema.safeParse(event).success).toBe(true)
    expect(event.payload.questions).toHaveLength(100)
    expect(countUnicodeCodePoints(event.payload.questions[0]?.answer.answer.text ?? '')).toBe(5000)
    const oversized = structuredClone(event)
    oversized.payload.questions[0]!.answer.answer.text = '😀'.repeat(1_100_000)
    expect(utf8ByteLength(JSON.stringify(oversized))).toBeGreaterThan(4 * 1024 * 1024)
    expect(StudyEventSchema.safeParse(oversized).success).toBe(false)
  })

  it('第 101 题或每题多一个字符时明确拒绝', () => {
    expect(validateSyntheticSessionLimit({ questionCount: 101, answerCodePoints: 5000, answerCodePoint: '题', kind: 'finalized' })).toMatchObject({
      ok: false,
      code: 'too_many_questions',
    })
    expect(validateSyntheticSessionLimit({ questionCount: 100, answerCodePoints: 5001, answerCodePoint: '题', kind: 'finalized' })).toMatchObject({
      ok: false,
      code: 'answer_too_long',
    })
    expect(validateSyntheticSessionLimit({ questionCount: 100, answerCodePoints: 5001, answerCodePoint: '😀', kind: 'checkpointed' })).toMatchObject({
      ok: false,
      code: 'answer_too_long',
    })
  })
})

const manifest: Manifest = {
  schema_version: 1,
  release: 'a'.repeat(64),
  totals: { subjects: 1, chapters: 1, questions: 1, exams: 0 },
  subjects: [
    {
      id: 'accounting',
      name: '会计',
      english_name: 'Accounting',
      description: '示例科目',
      chapter_count: 1,
      question_count: 1,
      term_count: 1,
    },
  ],
  questions: [
    {
      id: '00000000-0000-4000-8000-000000000011',
      version: 1,
      content_hash: 'b'.repeat(64),
      subject_id: 'accounting',
      chapter_id: '00000000-0000-4000-8000-000000000012',
      type: 'single_choice',
      max_score: 2,
    },
  ],
  exams: [],
  files: { bank: 'bank.json' },
}

describe('构建输出确定性', () => {
  function snapshotGeneratedContent(root: string): Record<string, string> {
    const snapshots: Record<string, string> = {}
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) {
          walk(full)
        } else {
          snapshots[relative(root, full)] = readFileSync(full, 'utf8')
        }
      }
    }
    walk(root)
    return snapshots
  }

  function buildInTempDir(): { root: string; files: Record<string, string> } {
    const root = mkdtempSync(join(tmpdir(), 'cpa-content-build-'))
    execFileSync(process.execPath, ['scripts/build-content.mjs', '--out', root], { cwd: process.cwd(), stdio: 'pipe' })
    return { root, files: snapshotGeneratedContent(root) }
  }

  it('使用 --out 临时目录构建，且不修改 tracked public/content', () => {
    const publicRoot = join(process.cwd(), 'public', 'content')
    const before = snapshotGeneratedContent(publicRoot)
    const first = buildInTempDir()
    const second = buildInTempDir()

    expect(second.files).toEqual(first.files)
    expect(first.files).toEqual(expect.objectContaining({}))
    expect(Object.keys(first.files).length).toBeGreaterThan(0)
    expect(snapshotGeneratedContent(publicRoot)).toEqual(before)

    rmSync(first.root, { recursive: true, force: true })
    rmSync(second.root, { recursive: true, force: true })
  })
})

describe('资源路径与 bank 文件名安全', () => {
  it('资源路径拒绝反斜杠、绝对路径、上级目录和空段', () => {
    expect(isSafeRelativeAssetPath('assets/example-diagram.svg')).toBe(true)
    expect(isSafeRelativeAssetPath('assets\\example-diagram.svg')).toBe(false)
    expect(isSafeRelativeAssetPath('/assets/example.svg')).toBe(false)
    expect(isSafeRelativeAssetPath('assets/../example.svg')).toBe(false)
    expect(isSafeRelativeAssetPath('assets//example.svg')).toBe(false)
    expect(isSafeRelativeAssetPath('assets/./example.svg')).toBe(false)
    expect(isSafeRelativeAssetPath('assets\\..\\example.svg')).toBe(false)
  })

  it('files.bank 只接受安全单文件名，bankUrl 拒绝越界路径', () => {
    expect(isSafeBankFileName('bank.json')).toBe(true)
    expect(isSafeBankFileName('bank-v1.json')).toBe(true)
    expect(isSafeBankFileName('../bank.json')).toBe(false)
    expect(isSafeBankFileName('releases/bank.json')).toBe(false)
    expect(isSafeBankFileName('bank\\v1.json')).toBe(false)
    expect(isSafeBankFileName('')).toBe(false)

    expect(ManifestSchema.safeParse({ ...manifest, files: { bank: '../bank.json' } }).success).toBe(false)
    expect(ManifestSchema.safeParse({ ...manifest, files: { bank: 'releases/bank.json' } }).success).toBe(false)

    const valid = parseManifest(manifest)
    expect(bankUrl(valid, './content')).toBe(`./content/releases/${'a'.repeat(64)}/bank.json`)
    expect(() => bankUrl({ ...valid, files: { bank: '../bank.json' } } as Manifest, './content')).toThrow()
    expect(() => bankUrl({ ...valid, release: 'not-a-hash' } as Manifest, './content')).toThrow()
  })
})

describe('release 纯接口', () => {
  it('校验并读取有效 manifest', () => {
    expect(ManifestSchema.safeParse(manifest).success).toBe(true)
    expect(validateManifest(manifest)).toMatchObject({ ok: true })
    expect(parseManifest(manifest).release).toBe('a'.repeat(64))
    expect(manifestUrl('./content')).toBe('./content/manifest.json')
    expect(bankUrl(parseManifest(manifest), './content')).toBe(`./content/releases/${'a'.repeat(64)}/bank.json`)
  })

  it('拒绝 release 哈希非法或字段缺失的 manifest', () => {
    expect(validateManifest({ ...manifest, release: 'not-a-hash' })).toMatchObject({ ok: false })
    expect(validateManifest({ ...manifest, files: { bank: '' } })).toMatchObject({ ok: false })
  })

  it('校验最小有效 bank 并拒绝未知字段', () => {
    const bank = {
      schema_version: 1,
      release: 'a'.repeat(64),
      subjects: [subjectFile()],
      chapters: [
        {
          id: validChapterId,
          subject_id: 'accounting',
          title: '示例章节',
          order: 1,
          description: '示例章节描述',
        },
      ],
      questions: [
        {
          content_hash: 'c'.repeat(64),
          question: singleQuestion(),
        },
      ],
      exams: [],
    }
    expect(validateBank(bank)).toMatchObject({ ok: true })
    expect(parseBank(bank).questions[0]?.question.id).toBe(validQuestionId)
    expect(validateBank({ ...bank, unknown: true })).toMatchObject({ ok: false })
  })
})
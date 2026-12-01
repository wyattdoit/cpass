import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  formatIssues,
  loadContentSources,
  validateAssets,
  validateSessionLimits,
} from './content-lib.mjs'
import {
  BankSchema,
  ChapterMetaSchema,
  ExamSummarySchema,
  ManifestSchema,
  QuestionSummarySchema,
  SCHEMA_VERSION,
  SubjectSummarySchema,
  canonicalizeQuestion,
  stableStringify,
} from '../src/domain/content.ts'

const contentRoot = join(process.cwd(), 'content')
const publicContentDir = join(process.cwd(), 'public', 'content')

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

function build() {
  const loaded = loadContentSources(contentRoot)
  const issues = [
    ...loaded.issues,
    ...validateAssets(contentRoot, loaded.chapters),
    ...validateSessionLimits(),
  ]
  if (issues.length > 0) {
    throw new Error(`题库校验失败，拒绝构建：\n${formatIssues(issues)}`)
  }

  const resourceHashes = new Map()
  for (const chapter of loaded.chapters) {
    for (const question of chapter.questions) {
      for (const asset of question.assets) {
        if (!resourceHashes.has(asset)) {
          const assetPath = join(contentRoot, ...asset.split('/'))
          if (!existsSync(assetPath)) {
            throw new Error(`资源不存在：${assetPath}`)
          }
          const content = readFileSync(assetPath)
          resourceHashes.set(asset, sha256Hex(content))
        }
      }
    }
  }

  const questionRecords = loaded.chapters
    .flatMap((chapter) => chapter.questions)
    .map((question) => {
      const canonical = canonicalizeQuestion(question)
      const assetHashes = canonical.assets
        .map((asset) => ({
          path: asset,
          sha256: resourceHashes.get(asset) ?? sha256Hex(''),
        }))
        .sort((a, b) => a.path.localeCompare(b.path))
      const contentHash = sha256Hex(
        stableStringify({
          question: canonical,
          assets: assetHashes,
        }),
      )
      return { content_hash: contentHash, question: canonical }
    })
    .sort((a, b) => a.question.id.localeCompare(b.question.id))

  const chapters = loaded.chapters
    .map((chapter) => ({
      id: chapter.id,
      subject_id: chapter.subject_id,
      title: chapter.title,
      order: chapter.order,
      description: chapter.description,
    }))
    .sort((a, b) => a.id.localeCompare(b.id))

  const subjects = [...loaded.subjects].sort((a, b) => a.id.localeCompare(b.id))
  const exams = [...loaded.exams].sort((a, b) => a.exam_id.localeCompare(b.exam_id))

  const bankCore = {
    schema_version: SCHEMA_VERSION,
    subjects,
    chapters,
    questions: questionRecords,
    exams,
  }

  const parsedChapters = chapters.map((chapter) => ChapterMetaSchema.parse(chapter))
  const parsedSubjects = subjects.map((subject) => subject)

  const release = sha256Hex(stableStringify(bankCore))
  const generatedAt = new Date().toISOString()

  const bank = {
    ...bankCore,
    chapters: parsedChapters,
    subjects: parsedSubjects,
    release,
    generated_at: generatedAt,
  }

  const bankCheck = BankSchema.safeParse(bank)
  if (!bankCheck.success) {
    throw new Error(
      `生成的题库 JSON 不符合 BankSchema：${bankCheck.error.issues
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('；')}`,
    )
  }

  const questionCount = questionRecords.length
  const manifestSubjects = subjects.map((subject) => {
    const subjectQuestions = questionRecords.filter((record) => record.question.subject_id === subject.id)
    const chapterCount = chapters.filter((chapter) => chapter.subject_id === subject.id).length
    return SubjectSummarySchema.parse({
      id: subject.id,
      name: subject.name,
      english_name: subject.english_name,
      description: subject.description,
      chapter_count: chapterCount,
      question_count: subjectQuestions.length,
      term_count: subject.terms.length,
    })
  })

  const manifestQuestions = questionRecords.map((record) =>
    QuestionSummarySchema.parse({
      id: record.question.id,
      version: record.question.version,
      content_hash: record.content_hash,
      subject_id: record.question.subject_id,
      chapter_id: record.question.chapter_id,
      type: record.question.type,
      max_score: record.question.max_score,
    }),
  )

  const manifestExams = exams.map((exam) =>
    ExamSummarySchema.parse({
      exam_id: exam.exam_id,
      subject_id: exam.subject_id,
      title: exam.title,
      exam_year: exam.exam_year,
      config_version: exam.config_version,
      duration_minutes: exam.duration_minutes,
      total_score: exam.total_score,
      pass_score: exam.pass_score,
      question_count: exam.question_ids.length,
    }),
  )

  const manifest = ManifestSchema.parse({
    schema_version: SCHEMA_VERSION,
    release,
    generated_at: generatedAt,
    totals: {
      subjects: subjects.length,
      chapters: chapters.length,
      questions: questionCount,
      exams: exams.length,
    },
    subjects: manifestSubjects,
    questions: manifestQuestions,
    exams: manifestExams,
    files: {
      bank: 'bank.json',
    },
  })

  const releaseDir = join(publicContentDir, 'releases', release)
  mkdirSync(releaseDir, { recursive: true })

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`
  const bankJson = `${JSON.stringify(bank, null, 2)}\n`

  writeFileSync(join(releaseDir, 'manifest.json'), manifestJson)
  writeFileSync(join(releaseDir, 'bank.json'), bankJson)
  writeFileSync(join(publicContentDir, 'manifest.json'), manifestJson)

  return {
    release,
    releaseDir,
    subjects: subjects.length,
    chapters: chapters.length,
    questions: questionCount,
    exams: exams.length,
  }
}

try {
  const summary = build()
  console.log(
    `内容构建完成：release ${summary.release.slice(0, 16)}… ` +
      `${summary.subjects} 科、${summary.chapters} 章、${summary.questions} 题、${summary.exams} 卷。`,
  )
  console.log(`输出目录：${summary.releaseDir}`)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
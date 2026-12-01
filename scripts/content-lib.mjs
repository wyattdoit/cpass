import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

import {
  ChapterSourceSchema,
  ExamConfigSchema,
  SubjectFileSchema,
  SUBJECT_IDS,
  MAX_SESSION_QUESTIONS,
  MAX_SUBJECTIVE_ANSWER_CODE_POINTS,
  validateContentBundle,
  validateSyntheticSessionLimit,
} from '../src/domain/content.ts'

export function readJson(path) {
  const raw = readFileSync(path, 'utf8')
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new Error(`无法解析 JSON：${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function parseWithSchema(schema, raw, path, issues) {
  const result = schema.safeParse(raw)
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('；')
    issues.push({ path, code: 'schema_invalid', message: detail })
    return undefined
  }
  return result.data
}

export function loadContentSources(contentRoot) {
  const subjectsDir = join(contentRoot, 'subjects')
  const examsDir = join(contentRoot, 'exams')
  const issues = []
  const subjects = []
  const chapters = []
  const exams = []

  const missingSubjects = SUBJECT_IDS.filter((id) => !existsSync(join(subjectsDir, `${id}.json`)))
  for (const subjectId of SUBJECT_IDS) {
    if (missingSubjects.includes(subjectId)) {
      issues.push({ path: join(subjectsDir, `${subjectId}.json`), code: 'missing_subject_file', message: `缺少科目文件 ${subjectId}.json` })
      continue
    }
    const subjectPath = join(subjectsDir, `${subjectId}.json`)
    const subject = parseWithSchema(SubjectFileSchema, readJson(subjectPath), subjectPath, issues)
    if (subject) {
      subjects.push(subject)
    }
  }

  for (const subject of subjects) {
    const chapterDir = join(subjectsDir, subject.id, 'chapters')
    if (!existsSync(chapterDir)) {
      issues.push({ path: chapterDir, code: 'missing_chapter_dir', message: `科目 ${subject.id} 缺少章节目录` })
      continue
    }
    const chapterFiles = readdirSync(chapterDir)
      .filter((file) => file.endsWith('.json'))
      .sort()
    if (chapterFiles.length === 0) {
      issues.push({ path: chapterDir, code: 'empty_chapter_dir', message: `科目 ${subject.id} 没有章节文件` })
      continue
    }
    for (const file of chapterFiles) {
      const chapterPath = join(chapterDir, file)
      const chapter = parseWithSchema(ChapterSourceSchema, readJson(chapterPath), chapterPath, issues)
      if (chapter) {
        chapters.push(chapter)
      }
    }
  }

  if (existsSync(examsDir)) {
    const examFiles = readdirSync(examsDir)
      .filter((file) => file.endsWith('.json'))
      .sort()
    for (const file of examFiles) {
      const examPath = join(examsDir, file)
      const exam = parseWithSchema(ExamConfigSchema, readJson(examPath), examPath, issues)
      if (exam) {
        exams.push(exam)
      }
    }
  } else {
    issues.push({ path: examsDir, code: 'missing_exam_dir', message: '缺少试卷配置目录 content/exams' })
  }

  const bundleIssues = validateContentBundle({ subjects, chapters, exams })
  for (const issue of bundleIssues) {
    issues.push({ path: contentRoot, code: issue.code, message: issue.message })
  }

  return { subjects, chapters, exams, issues }
}

function isValidAssetPath(value) {
  if (value.trim() === '' || value.startsWith('/')) {
    return false
  }
  const normalized = value.split('/').filter((part) => part !== '' && part !== '.')
  if (normalized.some((part) => part === '..')) {
    return false
  }
  return true
}

export function validateAssets(contentRoot, chapters) {
  const issues = []
  for (const chapter of chapters) {
    for (const question of chapter.questions) {
      for (const asset of question.assets) {
        if (!isValidAssetPath(asset)) {
          issues.push({
            path: contentRoot,
            code: 'invalid_asset_path',
            message: `题目 ${question.id} 的资源路径非法：${asset}`,
          })
          continue
        }
        const fullPath = join(contentRoot, ...asset.split('/'))
        if (!existsSync(fullPath)) {
          issues.push({
            path: fullPath,
            code: 'missing_asset',
            message: `题目 ${question.id} 引用的资源不存在：${asset}`,
          })
        }
      }
    }
  }
  return issues
}

export function validateSessionLimits() {
  const issues = []
  for (const kind of ['checkpointed', 'finalized']) {
    for (const codePoint of ['题', '😀']) {
      const valid = validateSyntheticSessionLimit({
        questionCount: MAX_SESSION_QUESTIONS,
        answerCodePoints: MAX_SUBJECTIVE_ANSWER_CODE_POINTS,
        answerCodePoint: codePoint,
        kind,
      })
      if (!valid.ok) {
        issues.push({
          path: 'session-serialization',
          code: valid.code ?? 'session_limit_invalid',
          message: `合法上限会话未能通过校验：${valid.message}`,
        })
      }

      const tooMany = validateSyntheticSessionLimit({
        questionCount: MAX_SESSION_QUESTIONS + 1,
        answerCodePoints: MAX_SUBJECTIVE_ANSWER_CODE_POINTS,
        answerCodePoint: codePoint,
        kind,
      })
      if (tooMany.ok) {
        issues.push({
          path: 'session-serialization',
          code: 'session_too_many_accepted',
          message: `${MAX_SESSION_QUESTIONS + 1} 题会话未被明确拒绝`,
        })
      }

      const tooLong = validateSyntheticSessionLimit({
        questionCount: MAX_SESSION_QUESTIONS,
        answerCodePoints: MAX_SUBJECTIVE_ANSWER_CODE_POINTS + 1,
        answerCodePoint: codePoint,
        kind,
      })
      if (tooLong.ok) {
        issues.push({
          path: 'session-serialization',
          code: 'session_too_long_accepted',
          message: `单题 ${MAX_SUBJECTIVE_ANSWER_CODE_POINTS + 1} 字符未被明确拒绝`,
        })
      }
    }
  }
  return issues
}

export function formatIssues(issues) {
  return issues
    .map((issue) => `${issue.code}: ${issue.message}${issue.path ? `\n  位置：${relative(process.cwd(), issue.path) || issue.path}` : ''}`)
    .join('\n')
}
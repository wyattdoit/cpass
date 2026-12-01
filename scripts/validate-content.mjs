import { join } from 'node:path'

import {
  formatIssues,
  loadContentSources,
  validateAssets,
  validateSessionLimits,
} from './content-lib.mjs'

const contentRoot = join(process.cwd(), 'content')

try {
  const loaded = loadContentSources(contentRoot)
  const issues = [
    ...loaded.issues,
    ...validateAssets(contentRoot, loaded.chapters),
    ...validateSessionLimits(),
  ]

  if (issues.length > 0) {
    console.error(`题库校验失败，共 ${issues.length} 个问题：\n${formatIssues(issues)}`)
    process.exitCode = 1
  } else {
    const questionCount = loaded.chapters.reduce((sum, chapter) => sum + chapter.questions.length, 0)
    console.log(
      `题库校验通过：${loaded.subjects.length} 个科目，${loaded.chapters.length} 个章节，${questionCount} 道题，${loaded.exams.length} 套试卷。`,
    )
  }
} catch (error) {
  console.error(`题库校验失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
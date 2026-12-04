import { BankSchema, ContentHashSchema, ManifestSchema, isSafeBankFileName } from '@/domain/content'
import type { Bank, Manifest } from '@/domain/content'

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: string[] }

const DEFAULT_CONTENT_BASE = './content'

function formatErrorIssues(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join('.') || '(root)'
    return `${path}: ${issue.message}`
  })
}

export function parseManifest(input: unknown): Manifest {
  return ManifestSchema.parse(input)
}

export function validateManifest(input: unknown): ValidationResult<Manifest> {
  const result = ManifestSchema.safeParse(input)
  if (result.success) {
    return { ok: true, value: result.data }
  }
  return { ok: false, issues: formatErrorIssues(result.error) }
}

export function parseBank(input: unknown): Bank {
  return BankSchema.parse(input)
}

export function validateBank(input: unknown): ValidationResult<Bank> {
  const result = BankSchema.safeParse(input)
  if (result.success) {
    return { ok: true, value: result.data }
  }
  return { ok: false, issues: formatErrorIssues(result.error) }
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

export function manifestUrl(baseUrl = DEFAULT_CONTENT_BASE): string {
  return `${trimTrailingSlash(baseUrl)}/manifest.json`
}

export function archivedManifestUrl(release: string, baseUrl = DEFAULT_CONTENT_BASE): string {
  return `${trimTrailingSlash(baseUrl)}/releases/${ContentHashSchema.parse(release)}/manifest.json`
}

export function bankUrl(manifest: Manifest, baseUrl = DEFAULT_CONTENT_BASE): string {
  if (!ContentHashSchema.safeParse(manifest.release).success) {
    throw new Error('非法 release 标识，拒绝生成题库地址')
  }
  if (!isSafeBankFileName(manifest.files.bank)) {
    throw new Error('非法 bank 文件名，拒绝生成题库地址')
  }
  return `${trimTrailingSlash(baseUrl)}/releases/${manifest.release}/${manifest.files.bank}`
}

export function questionSummary(manifest: Manifest, questionId: string) {
  return manifest.questions.find((question) => question.id === questionId)
}

export function subjectsForRelease(manifest: Manifest) {
  return manifest.subjects
}

export function examsForRelease(manifest: Manifest) {
  return manifest.exams
}

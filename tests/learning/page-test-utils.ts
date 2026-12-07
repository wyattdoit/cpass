import { QuestionDownloads } from '@/data/questions/downloads.ts'
import { QuestionRepository } from '@/data/questions/repository.ts'
import { parseBank, parseManifest } from '@/data/questions/release.ts'
import type { LearningContextValue } from '@/features/learning/learning-context.ts'
import type { Projection } from '@/domain/projection.ts'
import { contentBank, contentManifest } from './content-fixtures.ts'

export const testManifest = parseManifest(contentManifest)
export const testBank = parseBank(contentBank)
export const emptyProjection: Projection = {
  validEvents: [], invalidEventIds: [], conflictingEventIds: [], effectiveAttempts: [], questions: {}, sessions: {}, favorites: {}, plans: {}, practicePreferences: null, latestSelfGrades: {},
}

export function createLearningValue(overrides: Partial<LearningContextValue> = {}): LearningContextValue {
  const repository = new QuestionRepository({ fetcher: vi.fn() as unknown as typeof globalThis.fetch })
  return {
    store: null,
    repository,
    downloads: new QuestionDownloads(repository),
    sessions: null,
    manifest: testManifest,
    bank: testBank,
    events: [],
    projection: emptyProjection,
    contentLoading: false,
    dataLoading: false,
    error: null,
    loadBank: vi.fn(async () => testBank),
    loadRelease: vi.fn(async () => testBank),
    refreshContent: vi.fn(),
    refreshData: vi.fn(),
    createSession: vi.fn(async () => globalThis.crypto.randomUUID()),
    toggleFavorite: vi.fn(),
    submitSelfGrade: vi.fn(),
    savePlan: vi.fn(),
    savePracticePreferences: vi.fn(),
    ...overrides,
  }
}

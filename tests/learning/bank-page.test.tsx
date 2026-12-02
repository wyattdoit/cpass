import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { BankPage } from '@/features/bank/bank-page.tsx'
import { LearningContext } from '@/features/learning/learning-context.ts'
import type { LearningContextValue } from '@/features/learning/learning-context.ts'
import { QuestionDownloads } from '@/data/questions/downloads.ts'
import { QuestionRepository } from '@/data/questions/repository.ts'
import { parseBank, parseManifest } from '@/data/questions/release.ts'
import type { Projection } from '@/domain/projection.ts'
import { contentBank, contentManifest } from './content-fixtures.ts'

const manifest = parseManifest(contentManifest)
const bank = parseBank(contentBank)
const emptyProjection: Projection = {
  validEvents: [], invalidEventIds: [], conflictingEventIds: [], effectiveAttempts: [], questions: {}, sessions: {}, favorites: {}, plans: {}, latestSelfGrades: {},
}

function renderBank(overrides: Partial<LearningContextValue> = {}) {
  const repository = new QuestionRepository({ fetcher: vi.fn() as unknown as typeof globalThis.fetch })
  const createSession = vi.fn<LearningContextValue['createSession']>(async () => globalThis.crypto.randomUUID())
  const value: LearningContextValue = {
    store: null,
    repository,
    downloads: new QuestionDownloads(repository),
    sessions: null,
    manifest,
    bank,
    events: [],
    projection: emptyProjection,
    contentLoading: false,
    dataLoading: false,
    error: null,
    loadBank: vi.fn(async () => bank),
    loadRelease: vi.fn(async () => bank),
    refreshContent: vi.fn(),
    refreshData: vi.fn(),
    createSession,
    toggleFavorite: vi.fn(),
    submitSelfGrade: vi.fn(),
    savePlan: vi.fn(),
    ...overrides,
  }
  render(
    <MemoryRouter>
      <LearningContext.Provider value={value}>
        <Routes><Route index element={<BankPage />} /><Route path="/session/:sessionId" element={<p>会话已创建</p>} /></Routes>
      </LearningContext.Provider>
    </MemoryRouter>,
  )
  return { createSession }
}

describe('题库页面', () => {
  it('按默认科目创建练习并传递固定题目版本和哈希', async () => {
    const user = userEvent.setup()
    const { createSession } = renderBank()

    await user.click(screen.getByRole('button', { name: '开始 3 题练习' }))

    expect(createSession).toHaveBeenCalledOnce()
    const input = createSession.mock.calls[0]?.[0]
    if (!input) throw new Error('createSession was not called')
    expect(input).toMatchObject({ mode: 'practice', bank_release: manifest.release, subject_id: 'accounting' })
    expect(input.questions).toHaveLength(3)
    expect(input.questions.every((question) => question.version === 1 && question.content_hash.length === 64)).toBe(true)
    expect(await screen.findByText('会话已创建')).toBeInTheDocument()
  })

  it('使用投影筛选未掌握题目后再组卷', async () => {
    const user = userEvent.setup()
    const record = bank.questions.find((item) => item.question.subject_id === 'accounting')
    if (!record) throw new Error('missing fixture')
    const projection: Projection = {
      ...emptyProjection,
      questions: { [record.question.id]: { latest_attempt_id: globalThis.crypto.randomUUID(), status: 'incorrect', mastery: 'unmastered', self_score: null, max_score: record.question.max_score } },
    }
    const { createSession } = renderBank({ projection })

    await user.selectOptions(screen.getByLabelText('作答状态'), 'incorrect')
    await user.click(screen.getByRole('button', { name: '开始 1 题练习' }))

    const input = createSession.mock.calls[0]?.[0]
    if (!input) throw new Error('createSession was not called')
    expect(input.questions).toHaveLength(1)
    expect(input.questions[0]).toMatchObject({ question_id: record.question.id, content_hash: record.content_hash })
  })
})

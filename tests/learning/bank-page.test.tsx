import { render, screen, within } from '@testing-library/react'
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
  validEvents: [], invalidEventIds: [], conflictingEventIds: [], effectiveAttempts: [], questions: {}, sessions: {}, favorites: {}, plans: {}, practicePreferences: null, latestSelfGrades: {},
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
    savePracticePreferences: vi.fn(),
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
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', { writable: true, value: vi.fn().mockImplementation((media: string) => ({
      matches: false, media, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
    })) })
  })

  it('手机筛选可展开收起，空选择不能执行清空', async () => {
    const user = userEvent.setup()
    renderBank()

    const toggle = screen.getByRole('button', { name: '展开筛选' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByLabelText('科目')).not.toBeVisible()
    expect(screen.getByRole('button', { name: '清空选择' })).toBeDisabled()

    await user.click(toggle)
    expect(screen.getByRole('button', { name: '收起筛选' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('科目')).toBeVisible()
    expect(screen.getByRole('combobox', { name: '年份' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '收起筛选' }))
    expect(screen.getByLabelText('科目')).not.toBeVisible()
  })

  it('可以一键恢复默认筛选', async () => {
    const user = userEvent.setup()
    renderBank()

    await user.click(screen.getByRole('button', { name: '展开筛选' }))
    await user.selectOptions(screen.getByLabelText('科目'), 'all')
    await user.selectOptions(screen.getByLabelText('难度'), '3')
    await user.click(screen.getByRole('button', { name: '重置筛选' }))

    expect(screen.getByLabelText('科目')).toHaveValue('accounting')
    expect(screen.getByLabelText('难度')).toHaveValue('all')
  })

  it('显示和筛选题目年份，并按所选年份组卷', async () => {
    const user = userEvent.setup()
    const [sourceDated, tagged, undated] = bank.questions.filter(({ question }) => question.subject_id === 'accounting')
    if (!sourceDated || !tagged || !undated) throw new Error('missing fixtures')
    const { createSession } = renderBank({
      bank: {
        ...bank,
        questions: [
          { ...sourceDated, question: { ...sourceDated.question, source: { ...sourceDated.question.source, year: 2024 } } },
          { ...tagged, question: { ...tagged.question, tags: ['2025年', '2026', '2026 年'] } },
          { ...undated, question: { ...undated.question, stem: '2026 年发生的一笔交易。' } },
        ],
      },
    })

    await user.click(screen.getByRole('button', { name: '展开筛选' }))
    const year = screen.getByRole('combobox', { name: '年份' })
    expect(within(year).getAllByRole('option').map((option) => option.textContent)).toEqual(['全部年份', '2026年', '2025年', '2024年'])
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(within(screen.getAllByRole('article')[0]!).getByText('2024年')).toBeVisible()

    for (const value of ['2025', '2026']) {
      await user.selectOptions(year, value)
      expect(within(screen.getByRole('article')).getByText(`${value}年`)).toBeVisible()
    }

    await user.click(screen.getByRole('button', { name: '重置筛选' }))
    expect(year).toHaveValue('all')
    expect(screen.getAllByRole('article')).toHaveLength(3)

    const keyword = screen.getByRole('textbox', { name: '关键词或中英文术语' })
    await user.type(keyword, '2024年')
    expect(within(screen.getByRole('article')).getByText('2024年')).toBeVisible()
    await user.clear(keyword)

    await user.selectOptions(year, '2024')
    expect(within(screen.getByRole('article')).getByText('2024年')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '开始 1 题练习' }))
    expect(createSession.mock.calls[0]?.[0].questions).toMatchObject([{ question_id: sourceDated.question.id, content_hash: sourceDated.content_hash }])
  })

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

    await user.click(screen.getByRole('button', { name: '展开筛选' }))
    await user.selectOptions(screen.getByLabelText('作答状态'), 'incorrect')
    await user.click(screen.getByRole('button', { name: '开始 1 题练习' }))

    const input = createSession.mock.calls[0]?.[0]
    if (!input) throw new Error('createSession was not called')
    expect(input.questions).toHaveLength(1)
    expect(input.questions[0]).toMatchObject({ question_id: record.question.id, content_hash: record.content_hash })
  })
})

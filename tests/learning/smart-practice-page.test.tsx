import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { QuestionDownloads } from '@/data/questions/downloads.ts'
import { QuestionRepository } from '@/data/questions/repository.ts'
import { parseBank, parseManifest } from '@/data/questions/release.ts'
import type { QuestionType, QuestionVersionRecord } from '@/domain/content.ts'
import type { Projection } from '@/domain/projection.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import type { LearningContextValue } from '@/features/learning/learning-context.ts'
import { SmartPracticePage } from '@/features/practice/smart-practice-page.tsx'
import { contentBank, contentManifest } from './content-fixtures.ts'
import { createLearningValue } from './page-test-utils.ts'

const manifest = parseManifest(contentManifest)
const bank = parseBank(contentBank)
const emptyProjection: Projection = {
  validEvents: [], invalidEventIds: [], conflictingEventIds: [], effectiveAttempts: [], questions: {}, sessions: {}, favorites: {}, plans: {}, practicePreferences: null, latestSelfGrades: {},
}

function recordOfType(type: QuestionType): QuestionVersionRecord {
  const record = bank.questions.find(({ question }) => question.type === type)
  if (!record) throw new Error(`missing ${type} fixture`)
  return record
}

function renderPractice(options: { initialEntry?: string; projection?: Projection; dataLoading?: boolean } = {}) {
  const chapters = bank.chapters.filter((chapter) => chapter.subject_id === 'accounting')
  const [firstChapter, secondChapter] = chapters
  if (!firstChapter || !secondChapter) throw new Error('missing chapter fixtures')
  const makeRecord = (type: QuestionType, chapterId: string, sourceLabel: string) => {
    const record = recordOfType(type)
    return { ...record, question: { ...record.question, subject_id: 'accounting' as const, chapter_id: chapterId, source: { ...record.question.source, label: sourceLabel } } }
  }
  const records = [
    makeRecord('single_choice', firstChapter.id, '东奥'),
    makeRecord('multiple_choice', firstChapter.id, '斯尔'),
    makeRecord('subjective', firstChapter.id, '斯尔'),
    makeRecord('single_choice', secondChapter.id, '斯尔'),
  ]
  const repository = new QuestionRepository({ fetcher: vi.fn() as unknown as typeof globalThis.fetch })
  const createSession = vi.fn<LearningContextValue['createSession']>(async () => globalThis.crypto.randomUUID())
  const value: LearningContextValue = {
    store: null,
    repository,
    downloads: new QuestionDownloads(repository),
    sessions: {} as LearningContextValue['sessions'],
    manifest,
    bank: { ...bank, questions: records },
    events: [],
    projection: options.projection ?? emptyProjection,
    contentLoading: false,
    dataLoading: options.dataLoading ?? false,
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
  }
  render(
    <MemoryRouter initialEntries={[options.initialEntry ?? '/practice?subject=accounting']}>
      <LearningContext.Provider value={value}>
        <Routes>
          <Route path="/practice" element={<SmartPracticePage />} />
          <Route path="/session/:sessionId" element={<p>会话已创建</p>} />
        </Routes>
      </LearningContext.Provider>
    </MemoryRouter>,
  )
  return { createSession, firstChapter, secondChapter, records }
}

describe('章节练习页面', () => {
  it('采用已保存的默认科目和题数，显式 URL 科目仍然优先', () => {
    const projection: Projection = {
      ...emptyProjection,
      practicePreferences: { default_subject_id: 'taxation', default_question_count: 50 },
    }
    renderPractice({ initialEntry: '/practice', projection })
    expect(screen.getByLabelText('科目')).toHaveValue('taxation')
    expect(screen.getByLabelText('随机抽题数量')).toHaveValue('50')
  })

  it('远端偏好晚到时更新未编辑的科目和题数', () => {
    const projection: Projection = {
      ...emptyProjection,
      practicePreferences: { default_subject_id: 'taxation', default_question_count: 50 },
    }
    const value = createLearningValue({ savePracticePreferences: vi.fn() })
    const view = (next: LearningContextValue) => <MemoryRouter initialEntries={['/practice']}><LearningContext.Provider value={next}><Routes><Route path='/practice' element={<SmartPracticePage />} /></Routes></LearningContext.Provider></MemoryRouter>
    const { rerender } = render(view(value))
    expect(screen.getByLabelText('随机抽题数量')).toHaveValue('20')
    rerender(view({ ...value, projection }))
    expect(screen.getByLabelText('科目')).toHaveValue('taxation')
    expect(screen.getByLabelText('随机抽题数量')).toHaveValue('50')
  })

  it('学习数据加载完成前不初始化练习表单', () => {
    renderPractice({ dataLoading: true })
    expect(screen.queryByLabelText('随机抽题数量')).not.toBeInTheDocument()
    expect(screen.getByText('正在读取练习偏好…')).toBeInTheDocument()
  })

  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  })

  afterEach(() => vi.unstubAllGlobals())

  it('默认抽取 20 题并提供集中刷题数量选项', () => {
    renderPractice()

    const count = screen.getByLabelText('随机抽题数量')
    expect(count).toHaveValue('20')
    expect(Array.from(count.querySelectorAll('option')).map((option) => option.textContent)).toEqual([
      '20 题', '50 题', '100 题', '200 题',
    ])
  })

  it('按章节、来源和题型筛选后随机组卷', async () => {
    const user = userEvent.setup()
    const { createSession, firstChapter, records } = renderPractice()

    expect(screen.getByRole('heading', { name: '章节练习' })).toBeInTheDocument()
    expect(screen.queryByText('错题 / 未掌握')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '单选题' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: '多选题' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: '主观题' })).toBeChecked()

    await user.selectOptions(screen.getByLabelText('章节'), firstChapter.id)
    await user.click(screen.getByRole('checkbox', { name: '斯尔' }))
    await user.click(screen.getByRole('checkbox', { name: '主观题' }))

    expect(screen.getByText('本次随机抽取 · 1 题')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '开始随机练习' }))

    const input = createSession.mock.calls[0]?.[0]
    if (!input) throw new Error('createSession was not called')
    expect(input.questions).toHaveLength(1)
    expect(input.questions[0]?.question_id).toBe(records[1]?.question.id)
    expect(await screen.findByText('会话已创建')).toBeInTheDocument()
  })

  it('切换章节时清理失效来源，至少保留一种题型才能开始', async () => {
    const user = userEvent.setup()
    const { firstChapter, secondChapter } = renderPractice()

    await user.selectOptions(screen.getByLabelText('章节'), firstChapter.id)
    await user.click(screen.getByRole('checkbox', { name: '东奥' }))
    await user.selectOptions(screen.getByLabelText('章节'), secondChapter.id)
    expect(screen.queryByRole('checkbox', { name: '东奥' })).not.toBeInTheDocument()

    for (const label of ['单选题', '多选题', '主观题']) {
      await user.click(screen.getByRole('checkbox', { name: label }))
    }
    expect(screen.getByRole('button', { name: '开始随机练习' })).toBeDisabled()
    expect(screen.getByText('请至少选择一种题型。')).toBeInTheDocument()
  })
})

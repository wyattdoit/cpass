import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { QuestionDownloads } from '@/data/questions/downloads.ts'
import { QuestionRepository } from '@/data/questions/repository.ts'
import { parseBank, parseManifest } from '@/data/questions/release.ts'
import { MAX_SESSION_QUESTIONS, type QuestionType, type QuestionVersionRecord } from '@/domain/content.ts'
import type { Projection } from '@/domain/projection.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import type { LearningContextValue } from '@/features/learning/learning-context.ts'
import { SmartPracticePage } from '@/features/practice/smart-practice-page.tsx'
import { projectFixtures, submitted } from '../domain/fixtures.ts'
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

function renderPractice(options: { initialEntry?: string; projection?: Projection; dataLoading?: boolean; extraQuestions?: number; requestAiDiagnosis?: LearningContextValue['requestAiDiagnosis'] } = {}) {
  const chapters = bank.chapters.filter((chapter) => chapter.subject_id === 'accounting')
  const [firstChapter, secondChapter] = chapters
  if (!firstChapter || !secondChapter) throw new Error('missing chapter fixtures')
  const makeRecord = (type: QuestionType, chapterId: string, sourceLabel: string) => {
    const record = recordOfType(type)
    return { ...record, question: { ...record.question, subject_id: 'accounting' as const, chapter_id: chapterId, source: { ...record.question.source, label: sourceLabel } } }
  }
  const secondSingle = makeRecord('single_choice', secondChapter.id, '斯尔')
  secondSingle.question.id = crypto.randomUUID()
  const records = [
    makeRecord('single_choice', firstChapter.id, '东奥'),
    makeRecord('multiple_choice', firstChapter.id, '斯尔'),
    makeRecord('subjective', firstChapter.id, '斯尔'),
    secondSingle,
    ...Array.from({ length: options.extraQuestions ?? 0 }, () => {
      const record = makeRecord('single_choice', firstChapter.id, '斯尔')
      return { ...record, question: { ...record.question, id: globalThis.crypto.randomUUID() } }
    }),
  ]
  const repository = new QuestionRepository({ fetcher: vi.fn() as unknown as typeof globalThis.fetch })
  const createSession = vi.fn<LearningContextValue['createSession']>(async () => globalThis.crypto.randomUUID())
  const value: LearningContextValue = {
    store: null,
    repository,
    downloads: new QuestionDownloads(repository),
    sessions: {} as LearningContextValue['sessions'],
    manifest,
    bank: {
      ...bank,
      chapters: [...bank.chapters, { ...firstChapter, id: globalThis.crypto.randomUUID(), title: '空章节', order: secondChapter.order + 1 }],
      questions: records,
    },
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
    requestAiDiagnosis: options.requestAiDiagnosis,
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

  it('按章快捷组卷独立于自定义筛选，创建失败后可重试', async () => {
    const user = userEvent.setup()
    const { createSession, firstChapter, records } = renderPractice()
    createSession.mockRejectedValueOnce(new Error('暂时无法保存'))
    await user.click(screen.getByRole('checkbox', { name: '主观题' }))

    const chapters = screen.getByRole('region', { name: '按章练习' })
    const start = within(chapters).getByRole('button', { name: `开始练习 ${firstChapter.title}` })
    const emptyChapter = within(chapters).getByRole('heading', { name: '空章节' }).closest('li')!
    expect(emptyChapter).toHaveTextContent('暂无题目')
    expect(within(emptyChapter).queryByRole('button')).not.toBeInTheDocument()
    await user.click(start)
    expect(within(chapters).getByRole('alert')).toHaveTextContent('暂时无法保存')
    await user.click(start)

    const input = createSession.mock.calls[1]?.[0]
    expect(input?.questions.map((question) => question.question_id).sort()).toEqual(
      records.slice(0, 3).map(({ question }) => question.id).sort(),
    )
    expect(await screen.findByText('会话已创建')).toBeInTheDocument()
  })

  it('将进行中练习的已保存答案计入章节进度，并在新题后安排该题', async () => {
    const user = userEvent.setup()
    const { firstChapter, createSession } = renderPractice({ projection: {
      ...emptyProjection,
      sessions: {
        saved: {
          session_id: 'saved', status: 'active', final_event_id: null, questions: [], incomplete: false, conflicts: [], final: null,
          checkpoint: {
            bank_release: bank.release, subject_id: 'accounting', mode: 'practice', exam_id: null, config_version: null,
            position: 0, checkpoint_client_at: '2026-12-02T00:00:00.000Z', remaining_ms: 0,
            questions: [{
              question_id: recordOfType('multiple_choice').question.id, version: 1, content_hash: 'a'.repeat(64),
              duration_ms: 1000, draft: { selected_options: ['A'] },
            }],
          },
        },
      },
    } })
    const chapterRow = screen.getByRole('heading', { name: firstChapter.title }).closest('li')
    expect(chapterRow).toHaveTextContent('已完成 1 / 3 题 33%')
    await user.click(screen.getByRole('button', { name: `章节诊断 ${firstChapter.title}` }))
    expect(chapterRow).toHaveTextContent('满分 0 / 已评分 0 题')
    expect(chapterRow).toHaveTextContent('样本不足')
    expect(screen.queryByRole('button', { name: /专项补弱/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: `开始练习 ${firstChapter.title}` }))
    const input = createSession.mock.calls[0]?.[0]
    expect(input?.preserve_question_order).toBe(true)
    expect(input?.questions.map(({ question_type }) => question_type).at(-1)).toBe('multiple_choice')
  })

  it('按失分推荐补弱题型，显示真实可练题量，失败可重试且不混入其他章节', async () => {
    const user = userEvent.setup()
    const single = recordOfType('single_choice')
    const multi = recordOfType('multiple_choice')
    if (multi.question.type !== 'multiple_choice') throw new Error('缺少多选题')
    const selected = multi.question.answer.slice(0, 1)
    const attempts = [single, multi].map(({ question, content_hash }) => submitted({
      event_id: crypto.randomUUID(), aggregate_id: question.id,
      payload: {
        question_type: question.type, question_version: question.version, content_hash,
        answer: question.type === 'single_choice' ? { selected_option: 'X' } : { selected_options: selected },
        max_score: question.max_score, correct: false, score: 0,
      },
    }))
    const { firstChapter, createSession } = renderPractice({ projection: await projectFixtures(attempts) })
    await user.click(screen.getByRole('button', { name: `章节诊断 ${firstChapter.title}` }))
    const panel = within(screen.getByRole('region', { name: `${firstChapter.title} 章节诊断` }))
    expect(panel.getByText(/漏选 1 题/)).toBeVisible()
    expect(panel.getByLabelText('补练题型')).toHaveValue(multi.question.max_score > single.question.max_score ? 'multiple_choice' : 'single_choice')
    await user.selectOptions(panel.getByLabelText('补练题型'), 'multiple_choice')
    await user.selectOptions(panel.getByLabelText('训练题量'), '20')
    createSession.mockRejectedValueOnce(new Error('写入失败'))
    const start = panel.getByRole('button', { name: '专项补弱 1 题' })
    await user.click(start)
    expect(await screen.findByRole('alert')).toHaveTextContent('写入失败')
    await user.click(start)
    expect(createSession.mock.calls[1]?.[0].questions).toMatchObject([{ question_id: multi.question.id, chapter_id: firstChapter.id }])
    expect(await screen.findByText('会话已创建')).toBeVisible()
  })

  it('诊断链接恢复已展开的章节，切换科目后清除诊断', async () => {
    const user = userEvent.setup()
    const firstChapter = bank.chapters.find(chapter => chapter.subject_id === 'accounting')!
    renderPractice({ initialEntry: `/practice?subject=accounting&diagnosis=${firstChapter.id}` })
    const toggle = screen.getByRole('button', { name: `章节诊断 ${firstChapter.title}` })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    await user.selectOptions(screen.getByLabelText('科目'), 'taxation')
    expect(screen.queryByRole('region', { name: /章节诊断/ })).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('科目'), 'accounting')
    expect(screen.getByRole('button', { name: `章节诊断 ${firstChapter.title}` })).toHaveAttribute('aria-expanded', 'false')
  })

  it.each(['按章快捷', '自定义组卷'])('%s兼容超出单场上限的历史偏好', async (entry) => {
    const user = userEvent.setup()
    const { createSession, firstChapter } = renderPractice({
      extraQuestions: MAX_SESSION_QUESTIONS,
      projection: { ...emptyProjection, practicePreferences: { default_subject_id: 'accounting', default_question_count: 200 } },
    })
    expect(screen.getByText(`每章最多抽取 ${MAX_SESSION_QUESTIONS} 题，优先练习未做题。`)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: `本次随机抽取 · ${MAX_SESSION_QUESTIONS} 题` })).toBeInTheDocument()

    const button = entry === '按章快捷' ? `开始练习 ${firstChapter.title}` : '开始随机练习'
    await user.click(screen.getByRole('button', { name: button }))
    expect(createSession.mock.calls[0]?.[0].questions).toHaveLength(MAX_SESSION_QUESTIONS)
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
  it('AI 只在点击后解读本章，发送统计和错题题干但不发送作答', async () => {
    const user = userEvent.setup()
    const single = recordOfType('single_choice')
    const event = submitted({
      event_id: crypto.randomUUID(), aggregate_id: single.question.id,
      payload: { content_hash: single.content_hash, question_version: single.question.version, max_score: single.question.max_score, answer: { selected_option: '私密作答' }, correct: false, score: 0 },
    })
    const requestAiDiagnosis = vi.fn().mockResolvedValue({ summary: '先练本章单选题', steps: ['纠正错题', '完成专项练习', '按期复习'] })
    const { firstChapter } = renderPractice({ projection: await projectFixtures([event]), requestAiDiagnosis })
    await user.click(screen.getByRole('button', { name: `章节诊断 ${firstChapter.title}` }))
    expect(requestAiDiagnosis).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'AI 解读本章' }))
    expect(await screen.findByText('先练本章单选题')).toBeVisible()
    expect(screen.getByText('纠正错题')).toBeVisible()
    const input = requestAiDiagnosis.mock.calls[0]?.[0]
    expect(input).toMatchObject({ chapter: firstChapter.title, graded: 1, mastered: 0, examples: [single.question.stem] })
    expect(JSON.stringify(input)).not.toContain('私密作答')
    expect(input).not.toHaveProperty('answer')
    expect(screen.getByRole('button', { name: /专项补弱/ })).toBeEnabled()
  })

  it('AI 服务失败时保留章节统计和专项练习，可重试', async () => {
    const user = userEvent.setup()
    const single = recordOfType('single_choice')
    const event = submitted({ aggregate_id: single.question.id, payload: { content_hash: single.content_hash, question_version: single.question.version, max_score: single.question.max_score, correct: false, score: 0 } })
    const requestAiDiagnosis = vi.fn().mockRejectedValueOnce(new Error('AI 暂时不可用')).mockResolvedValueOnce({ summary: '重试成功', steps: ['一', '二', '三'] })
    const { firstChapter } = renderPractice({ projection: await projectFixtures([event]), requestAiDiagnosis })
    await user.click(screen.getByRole('button', { name: `章节诊断 ${firstChapter.title}` }))
    await user.click(screen.getByRole('button', { name: 'AI 解读本章' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('AI 暂时不可用')
    expect(screen.getByRole('button', { name: /专项补弱/ })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'AI 解读本章' }))
    expect(await screen.findByText('重试成功')).toBeVisible()
  })
})

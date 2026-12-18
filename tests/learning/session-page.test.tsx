import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { SessionService } from '@/data/local/session-service.ts'
import type { RequestAiGrade } from '@/data/supabase/subjective-grading-api.ts'
import type { SessionCheckpointedEvent } from '@/domain/events.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { sessionDefinitions } from '@/features/learning/question-utils.ts'
import { SessionPage } from '@/features/practice/session-page.tsx'
import { createLearningValue, emptyProjection, testBank } from './page-test-utils.ts'

const sessionId = '10000000-0000-4000-8000-000000000099'

beforeEach(() => sessionStorage.clear())

function renderSession(includeMultiple = false, requestAiGrade?: RequestAiGrade, mode: 'practice' | 'exam' = 'practice') {
  const record = testBank.questions[0]
  const multiple = testBank.questions.find(({ question }) => question.type === 'multiple_choice')
  const subjective = testBank.questions.find(({ question }) => question.type === 'subjective')
  if (!record || !multiple || !subjective) throw new Error('missing question fixture')
  const records = requestAiGrade ? [subjective, multiple, record] : includeMultiple ? [record, multiple] : [record]
  const exam = mode === 'exam' ? testBank.exams.find((item) => item.allow_return) : undefined
  if (mode === 'exam' && !exam) throw new Error('missing exam fixture')
  const checkpoint: SessionCheckpointedEvent['payload'] = {
    bank_release: testBank.release,
    subject_id: 'accounting',
    mode,
    exam_id: exam?.exam_id ?? null,
    config_version: exam?.config_version ?? null,
    questions: sessionDefinitions(records).map((question) => ({
      question_id: question.question_id,
      version: question.version,
      content_hash: question.content_hash,
      duration_ms: 0,
      draft: null,
    })),
    position: 0,
    checkpoint_client_at: '2026-12-02T00:00:00.000Z',
    remaining_ms: 0,
  }
  const sessions = {
    resumeSession: vi.fn(async () => ({ checkpoint, remaining_ms: 0, deadline: null, finalized: null })),
    saveCheckpoint: vi.fn(async () => null),
  } as unknown as SessionService
  const value = createLearningValue({
    sessions,
    requestAiGrade,
    projection: {
      ...emptyProjection,
      sessions: {
        [sessionId]: {
          session_id: sessionId,
          status: 'active',
          final_event_id: null,
          questions: [],
          incomplete: false,
          conflicts: [],
          checkpoint,
          final: null,
        },
      },
    },
  })
  render(
    <MemoryRouter initialEntries={[`/session/${sessionId}`]}>
      <LearningContext.Provider value={value}>
        <Routes><Route path="/session/:sessionId" element={<SessionPage />} /></Routes>
      </LearningContext.Provider>
    </MemoryRouter>,
  )
  return { sessions, subjective: subjective.question }
}

it('允许返回的模拟考试可直接点击题号跳题', async () => {
  const user = userEvent.setup()
  renderSession(true, undefined, 'exam')

  const secondNumber = await screen.findByRole('button', { name: '转到第 2 题，未作答' })
  await user.click(secondNumber)

  expect(secondNumber).toHaveAttribute('aria-current', 'step')
  expect(screen.getByRole('heading', { name: '模拟考试 · 第 2 / 2 题' })).toHaveFocus()
})

describe('练习即时反馈', () => {
  it.each([
    { answer: '102 万元', label: '回答正确', color: 'bg-emerald-200', mark: '✓' },
    { answer: '100 万元', label: '回答错误', color: 'bg-red-200', mark: '×' },
  ])('选择后展示 %s 反馈、展开解析并标记题号', async ({ answer, label, color, mark }) => {
    const user = userEvent.setup()
    renderSession()

    await user.click(await screen.findByRole('radio', { name: new RegExp(answer) }))

    expect(screen.getByText(label, { exact: true })).toBeInTheDocument()
    const summary = screen.getByText('答案与解析', { exact: true })
    expect(summary.closest('details')).toHaveAttribute('open')
    expect(screen.getByText('正确答案 B', { exact: true })).toBeInTheDocument()
    expect(screen.getByText('正确选项', { exact: true })).toBeInTheDocument()
    expect(screen.getByText(/运输费等必要支出应当计入成本/)).toBeInTheDocument()
    const questionNumber = screen.getByRole('button', { name: `转到第 1 题，${label}` })
    expect(questionNumber).toHaveClass(color)
    expect(questionNumber).toHaveTextContent(mark)
  })
})

it('旧练习按题型连续编号，恢复原题，跳题和键盘切题沿用显示顺序', async () => {
  const user = userEvent.setup()
  const { sessions } = renderSession(false, vi.fn())
  const sheet = within(await screen.findByRole('navigation', { name: '答题卡' }))
  const groups = sheet.getAllByRole('group')
  expect(groups.map((group) => within(group).getByRole('heading').textContent)).toEqual(['单选题', '多选题', '主观题'])
  expect(groups.map((group) => within(group).getByRole('button').textContent)).toEqual(['1', '2', '3'])
  expect(screen.getByRole('heading', { name: '练习 · 第 3 / 3 题' })).toBeVisible()
  expect(screen.getByRole('textbox', { name: /作答内容/ })).toBeVisible()
  await user.click(sheet.getByRole('button', { name: '转到第 1 题，未作答' }))
  expect(screen.getByRole('radio', { name: /B\s*102 万元/ })).toBeVisible()
  await waitFor(() => expect(sessions.saveCheckpoint).toHaveBeenCalledWith(expect.objectContaining({ position: 2 })))
  await user.keyboard('{ArrowRight}')
  expect(sheet.getByRole('button', { name: '转到第 2 题，未作答' })).toHaveAttribute('aria-current', 'step')
  expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0)
  await user.click(screen.getByRole('button', { name: '下一题' }))
  expect(screen.getByRole('textbox', { name: /作答内容/ })).toBeVisible()
})

it('数字键可暂选和取消单选，切题保留暂选，回车提交后锁定', async () => {
  const user = userEvent.setup()
  renderSession(true)
  const first = await screen.findByRole('radio', { name: /A\s*100 万元/ })

  await user.keyboard('{ArrowLeft}1')
  expect(first).toBeChecked()
  expect(screen.getByRole('button', { name: '转到第 1 题，已暂选' })).toHaveClass('bg-violet-200')
  expect(screen.queryByText('答案与解析')).not.toBeInTheDocument()
  await user.keyboard('1')
  expect(first).not.toBeChecked()
  expect(screen.getByRole('button', { name: '转到第 1 题，未作答' })).toHaveClass('bg-slate-100', 'aria-[current=step]:bg-violet-700')
  await user.keyboard('12{ArrowRight}')
  expect(screen.getByRole('heading', { name: '练习 · 第 2 / 2 题' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '转到第 1 题，已暂选' })).toHaveClass('bg-violet-200')
  await user.keyboard('{ArrowRight}{ArrowLeft}')
  const second = screen.getByRole('radio', { name: /B\s*102 万元/ })
  expect(second).toBeChecked()
  await user.keyboard('{Enter}2')
  expect(second).toBeChecked()
  expect(second).toBeDisabled()
  expect(screen.getByText('回答正确', { exact: true })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '转到第 1 题，回答正确' })).toHaveClass('bg-emerald-200')
})

it('多选至少选择两项，回车提交后锁定', async () => {
  const user = userEvent.setup()
  renderSession(true)
  await screen.findByRole('radio', { name: /B\s*102 万元/ })
  await user.keyboard('{ArrowRight}')
  const [first, second] = screen.getAllByRole('checkbox')
  if (!first || !second) throw new Error('missing options')

  await user.keyboard('1')
  await user.click(second)
  expect(first).toBeChecked()
  expect(second).toBeChecked()
  await user.keyboard('1')
  expect(first).not.toBeChecked()
  expect(second).toBeChecked()
  await user.keyboard('{Enter}')
  expect(screen.getByText('多选题至少选择 2 项，请再选择 1 项后提交')).toBeVisible()
  expect(second).toBeEnabled()
  expect(screen.queryByText('答案与解析')).not.toBeInTheDocument()
  await user.keyboard('1{Enter}')
  expect(second).toBeChecked()
  expect(second).toBeDisabled()
  expect(screen.getByText('答案与解析')).toBeInTheDocument()
})

it('多选只选一项时阻止完成练习，补足两项后可继续', async () => {
  const user = userEvent.setup()
  renderSession(true)
  await screen.findByRole('radio', { name: /B\s*102 万元/ })
  await user.keyboard('{ArrowRight}')
  const [first, second] = screen.getAllByRole('checkbox')
  if (!first || !second) throw new Error('missing options')

  await user.click(first)
  await user.click(screen.getByRole('button', { name: '完成练习' }))

  expect(screen.queryByRole('dialog', { name: '完成练习' })).not.toBeInTheDocument()
  expect(screen.getByText('多选题至少选择 2 项，请再选择 1 项后提交')).toBeVisible()
  await user.click(second)
  await user.click(screen.getByRole('button', { name: '完成练习' }))
  expect(screen.getByRole('dialog', { name: '完成练习' })).toBeVisible()
})

it('答错后切到不同题型时只显示当前题', async () => {
  const user = userEvent.setup()
  renderSession(true)
  await user.click(await screen.findByRole('radio', { name: /A\s*100 万元/ }))
  expect(screen.getByText('回答错误', { exact: true })).toBeVisible()

  await user.click(screen.getByRole('button', { name: '下一题' }))

  expect(screen.getByRole('heading', { name: '练习 · 第 2 / 2 题' })).toBeVisible()
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0)
})

it('可批改主观题草稿并在切题后查看；改答案时隐藏旧建议', async () => {
  const user = userEvent.setup()
  const requestAiGrade = vi.fn<RequestAiGrade>().mockImplementation(async (question) => question.rubric.map(({ id }) => ({
    rubric_id: id, score: 0, reason: '需要补充计算步骤。',
  })))
  const { subjective } = renderSession(false, requestAiGrade)
  const answer = await screen.findByRole('textbox', { name: /作答内容/ })
  expect(screen.getByRole('button', { name: 'AI 批改' })).toBeDisabled()
  await user.type(answer, '我的答案')
  await user.click(screen.getByRole('button', { name: 'AI 批改' }))
  expect(await screen.findAllByText('需要补充计算步骤。')).not.toHaveLength(0)
  expect(requestAiGrade).toHaveBeenCalledExactlyOnceWith(subjective, '我的答案')
  expect(screen.queryByText('参考答案')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: '上一题' }))
  await user.click(screen.getByRole('button', { name: '下一题' }))
  expect(screen.getAllByText('需要补充计算步骤。')).not.toHaveLength(0)
  await user.type(screen.getByRole('textbox', { name: /作答内容/ }), '和计算步骤')
  expect(screen.queryByText('需要补充计算步骤。')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'AI 批改' })).toBeEnabled()
})

it('逐题倒计时在切题时暂停，归零后仍能答题', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] })
  try {
    await act(async () => { renderSession(true) })
    expect(screen.getByRole('timer')).toHaveTextContent('00:02:00')
    await act(async () => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('timer')).toHaveTextContent('00:01:59')
    act(() => screen.getByRole('button', { name: '下一题' }).click())
    expect(screen.getByRole('timer')).toHaveTextContent('00:03:00')
    await act(async () => vi.advanceTimersByTime(5000))
    act(() => screen.getByRole('button', { name: '上一题' }).click())
    expect(screen.getByRole('timer')).toHaveTextContent('00:01:59')
    await act(async () => vi.advanceTimersByTime(119_000))
    expect(screen.getByRole('timer')).toHaveTextContent('00:00:00')
    expect(screen.getByRole('radio', { name: /B\s*102 万元/ })).toBeEnabled()
    expect(screen.getByText('建议用时已到，可继续作答。')).toBeVisible()
  } finally {
    vi.useRealTimers()
  }
})

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { SessionService } from '@/data/local/session-service.ts'
import type { SessionCheckpointedEvent } from '@/domain/events.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { sessionDefinitions } from '@/features/learning/question-utils.ts'
import { SessionPage } from '@/features/practice/session-page.tsx'
import { createLearningValue, emptyProjection, testBank } from './page-test-utils.ts'

const sessionId = '10000000-0000-4000-8000-000000000099'

function renderSession(includeMultiple = false) {
  const record = testBank.questions[0]
  const multiple = testBank.questions.find(({ question }) => question.type === 'multiple_choice')
  if (!record || !multiple) throw new Error('missing question fixture')
  const checkpoint: SessionCheckpointedEvent['payload'] = {
    bank_release: testBank.release,
    subject_id: 'accounting',
    mode: 'practice',
    exam_id: null,
    config_version: null,
    questions: sessionDefinitions(includeMultiple ? [record, multiple] : [record]).map((question) => ({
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
}

describe('练习即时反馈', () => {
  it.each([
    { answer: '102 万元', label: '回答正确', color: 'bg-emerald-50' },
    { answer: '100 万元', label: '回答错误', color: 'bg-red-50' },
  ])('选择后展示 %s 反馈、展开解析并标记题号', async ({ answer, label, color }) => {
    const user = userEvent.setup()
    renderSession()

    await user.click(await screen.findByRole('radio', { name: answer }))

    expect(screen.getByText(label, { exact: true })).toBeInTheDocument()
    const summary = screen.getByText('答案与解析', { exact: true })
    expect(summary.closest('details')).toHaveAttribute('open')
    expect(screen.getByText(/运输费等必要支出应当计入成本/)).toBeInTheDocument()
    const questionNumber = screen.getByRole('button', { name: `转到第 1 题，${label}` })
    expect(questionNumber).toHaveClass(color)
  })
})

it('数字键可暂选和取消单选，切题保留暂选，回车提交后锁定', async () => {
  const user = userEvent.setup()
  renderSession(true)
  const first = await screen.findByRole('radio', { name: '100 万元' })

  await user.keyboard('{ArrowLeft}1')
  expect(first).toBeChecked()
  expect(screen.queryByText('答案与解析')).not.toBeInTheDocument()
  await user.keyboard('1')
  expect(first).not.toBeChecked()
  await user.keyboard('12{ArrowRight}')
  expect(screen.getByRole('heading', { name: '练习 · 第 2 / 2 题' })).toBeInTheDocument()
  await user.keyboard('{ArrowRight}{ArrowLeft}')
  const second = screen.getByRole('radio', { name: '102 万元' })
  expect(second).toBeChecked()
  await user.keyboard('{Enter}2')
  expect(second).toBeChecked()
  expect(second).toBeDisabled()
  expect(screen.getByText('回答正确', { exact: true })).toBeInTheDocument()
})

it('多选可用数字和鼠标增减选项，回车提交后锁定', async () => {
  const user = userEvent.setup()
  renderSession(true)
  await screen.findByRole('radio', { name: '102 万元' })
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
  await user.keyboard('{Enter}2')
  expect(second).toBeChecked()
  expect(second).toBeDisabled()
  expect(screen.getByText('答案与解析')).toBeInTheDocument()
})

it('答错后切到不同题型时只显示当前题', async () => {
  const user = userEvent.setup()
  renderSession(true)
  await user.click(await screen.findByRole('radio', { name: '100 万元' }))
  expect(screen.getByText('回答错误', { exact: true })).toBeVisible()

  await user.click(screen.getByRole('button', { name: '下一题' }))

  expect(screen.getByRole('heading', { name: '练习 · 第 2 / 2 题' })).toBeVisible()
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0)
})

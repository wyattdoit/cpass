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

function renderSession() {
  const record = testBank.questions[0]
  if (!record) throw new Error('missing question fixture')
  const checkpoint: SessionCheckpointedEvent['payload'] = {
    bank_release: testBank.release,
    subject_id: 'accounting',
    mode: 'practice',
    exam_id: null,
    config_version: null,
    questions: sessionDefinitions([record]).map((question) => ({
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

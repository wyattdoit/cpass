import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import type { AttemptSubmittedEvent } from '@/domain/events.ts'
import type { QuestionProjection } from '@/domain/projection.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { ReviewPage } from '@/features/review/review-page.tsx'
import { submitted } from '../domain/fixtures.ts'
import { createLearningValue, emptyProjection, testBank } from './page-test-utils.ts'

const record = testBank.questions[0]!

function renderReview(questionProjection: QuestionProjection, effectiveAttempts: AttemptSubmittedEvent[] = []) {
  const value = createLearningValue({
    projection: {
      ...emptyProjection,
      effectiveAttempts,
      questions: { [record.question.id]: questionProjection },
    },
  })
  render(
    <MemoryRouter>
      <LearningContext.Provider value={value}><ReviewPage /></LearningContext.Provider>
    </MemoryRouter>,
  )
}

function oldWrongAttempt() {
  return submitted({
    aggregate_id: record.question.id,
    payload: { content_hash: record.content_hash, max_score: record.question.max_score, score: record.question.max_score },
  })
}

function question(overrides: Partial<QuestionProjection>): QuestionProjection {
  return {
    latest_attempt_id: '10000000-0000-4000-8000-000000000005',
    status: 'incorrect',
    mastery: 'unmastered',
    self_score: null,
    max_score: record.question.max_score,
    ...overrides,
  }
}

describe('个人错题集', () => {
  it('用原题答案识别旧版误记为正确的作答', async () => {
    renderReview(question({ status: 'correct', mastery: 'mastered' }), [oldWrongAttempt()])
    expect(await screen.findByRole('button', { name: '个人错题集 1' })).toBeInTheDocument()
  })

  it('重练答对后仍可查看曾答错的题目', async () => {
    renderReview(question({ status: 'correct', mastery: 'mastered', latest_attempt_id: 'newer' }), [oldWrongAttempt()])
    expect(await screen.findByRole('button', { name: '个人错题集 0' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: '包含已掌握的错题' }))
    expect(screen.getByText(record.question.stem)).toBeInTheDocument()
  })

  it('自动汇总未掌握题并显示数量，无需手动添加', async () => {
    renderReview(question({}))

    expect(await screen.findByRole('heading', { name: '个人错题集' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '个人错题集 1' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(record.question.stem)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '再练此题' })).toBeInTheDocument()
  })

  it('待自评题目不会提前混进错题集', async () => {
    renderReview(question({ status: 'pending_self_grading' }))

    expect(await screen.findByRole('button', { name: '个人错题集 0' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '暂无错题' })).toBeInTheDocument()
    expect(screen.queryByText(record.question.stem)).not.toBeInTheDocument()
  })

  it('最新作答已掌握后自动移出错题集', async () => {
    renderReview(question({ status: 'correct', mastery: 'mastered' }))

    expect(await screen.findByRole('button', { name: '个人错题集 0' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '暂无错题' })).toBeInTheDocument()
    expect(screen.queryByText(record.question.stem)).not.toBeInTheDocument()
  })
})

describe('间隔复习', () => {
  it('逾期题按到期顺序分科组卷，切换科目和重试不打乱顺序', async () => {
    const user = userEvent.setup()
    const single = testBank.questions.find(item => item.question.type === 'single_choice')!
    const items = ['accounting', 'taxation', 'accounting'] as const
    const questions = items.map(subject_id => ({
      ...single, question: { ...single.question, subject_id, id: crypto.randomUUID() },
    }))
    const attempts = [2, 1, 0].map((i, day) => {
      const { question, content_hash } = questions[i]!
      return submitted({
        event_id: crypto.randomUUID(), aggregate_id: question.id, client_at: new Date(Date.UTC(2020, 0, day + 1)).toISOString(),
        payload: { subject_id: question.subject_id, content_hash, question_version: question.version, max_score: question.max_score, score: question.max_score },
      })
    })
    const createSession = vi.fn().mockRejectedValueOnce(new Error('保存失败')).mockResolvedValue('session')
    const value = createLearningValue({ createSession, projection: { ...emptyProjection, effectiveAttempts: attempts } })
    value.bank = { ...testBank, questions }
    value.manifest = { ...value.manifest!, questions: questions.map(({ question, content_hash }) => ({ ...question, content_hash })) }
    render(
      <MemoryRouter initialEntries={['/review?type=spaced']}>
        <LearningContext.Provider value={value}><ReviewPage /></LearningContext.Provider>
      </MemoryRouter>,
    )
    expect(screen.getByText(/其中 3 题逾期/)).toBeVisible()
    const scope = screen.getByLabelText('复习范围')
    await user.selectOptions(scope, 'taxation')
    expect(screen.getByRole('button', { name: '开始复习 · 税法 1 题' })).toBeVisible()
    await user.selectOptions(scope, 'all')
    const button = screen.getByRole('button', { name: '开始复习 · 会计 2 题' })
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
    await user.click(button)
    expect(createSession.mock.calls[1]?.[0]).toMatchObject({
      subject_id: 'accounting', preserve_question_order: true,
      questions: [{ question_id: questions[2]!.question.id }, { question_id: questions[0]!.question.id }],
    })
  })
})

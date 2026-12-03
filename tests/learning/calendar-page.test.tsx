import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { AttemptSelfGradedEvent } from '@/domain/events.ts'
import { LearningCalendarPage } from '@/features/calendar/calendar-page.tsx'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { base, finalized, ids, projectFixtures, submitted } from '../domain/fixtures.ts'
import { createLearningValue } from './page-test-utils.ts'

function renderCalendar(overrides: Parameters<typeof createLearningValue>[0] = {}) {
  return render(
    <LearningContext.Provider value={createLearningValue(overrides)}>
      <LearningCalendarPage />
    </LearningContext.Provider>,
  )
}

describe('学习日历', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T16:30:00.000Z'))
  })

  afterEach(() => vi.useRealTimers())

  it('默认查看北京时间的今天，可以连续翻月并返回今天', async () => {
    const user = userEvent.setup()
    renderCalendar()
    expect(screen.getByRole('heading', { name: '学习日历' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '2026年12月3日' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2026-12-03，0 次作答' })).toHaveAttribute('aria-current', 'date')
    expect(screen.getByText('当天暂无作答记录。')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: '刷题趋势' })).getByText('本月暂无作答记录。')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '下个月' }))
    expect(screen.getByRole('heading', { name: '2027年1月' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '上个月' }))
    await user.click(screen.getByRole('button', { name: '上个月' }))
    expect(screen.getByRole('heading', { name: '2026年11月' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2026-11-30，0 次作答' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /2026-12-01/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '今天' }))
    expect(screen.getByRole('button', { name: '2026-12-03，0 次作答' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('按有效作答的北京时间记入日期，自评更新原作答日', async () => {
    const user = userEvent.setup()
    const objective = submitted({ client_at: '2026-11-30T16:20:00.000Z' })
    const subjective = submitted({
      event_id: '10000000-0000-4000-8000-000000000022',
      client_at: '2026-12-01T02:00:00.000Z',
      payload: { subject_id: 'auditing', question_type: 'subjective', answer: { text: '作答' }, correct: null, score: 0 },
    })
    const grade: AttemptSelfGradedEvent = {
      ...base,
      event_type: 'attempt.self_graded',
      event_id: '10000000-0000-4000-8000-000000000023',
      aggregate_id: ids.question,
      client_at: '2026-12-02T00:30:00.000Z',
      payload: { attempt_id: subjective.event_id, self_score: 6, max_score: 10, rubric_results: [] },
    }
    const unresolvedExamAttempt = submitted({
      event_id: '10000000-0000-4000-8000-000000000024',
      client_at: '2026-12-01T02:00:00.000Z',
      payload: { mode: 'exam', session_id: finalized().aggregate_id },
    })
    const projection = await projectFixtures([objective, subjective, grade, unresolvedExamAttempt])
    renderCalendar({ projection, bank: null, manifest: null })
    await user.click(screen.getByRole('button', { name: '2026-12-01，2 次作答' }))

    const day = within(screen.getByRole('region', { name: '2026年12月1日' }))
    expect(day.getByText('练习 2 · 考试 0')).toBeInTheDocument()
    expect(day.getByText('答对 1 / 1 次')).toBeInTheDocument()
    expect(day.getByText('0 次')).toBeInTheDocument()
    expect(day.getByText('审计 1 次')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2026-12-02，0 次作答' })).toBeInTheDocument()

    const trend = within(screen.getByRole('region', { name: '刷题趋势' }))
    const chart = trend.getByRole('img', { name: '2026年12月每日有效作答次数折线图' })
    expect(chart.querySelector('polyline')).toHaveAttribute('points', '0,0 50,100 100,100')
    expect(trend.getByText(/· 2 次作答/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '2026-12-02，0 次作答' }))
    expect(trend.getByText(/· 0 次作答/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '上个月' }))
    expect(trend.queryByRole('img')).not.toBeInTheDocument()
    expect(trend.getByText('本月暂无作答记录。')).toBeInTheDocument()
  })
})

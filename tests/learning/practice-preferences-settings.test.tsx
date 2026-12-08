import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import type { LearningContextValue } from '@/features/learning/learning-context.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { PracticePreferencesSettings } from '@/features/settings/practice-preferences-settings.tsx'
import { createLearningValue, emptyProjection } from './page-test-utils.ts'

function renderPreferences(overrides: Partial<LearningContextValue> = {}) {
  const savePracticePreferences = vi.fn(async () => {})
  const value = createLearningValue({ savePracticePreferences, ...overrides })
  render(<MemoryRouter><LearningContext.Provider value={value}><PracticePreferencesSettings /></LearningContext.Provider></MemoryRouter>)
  return { savePracticePreferences }
}

describe('学习偏好', () => {
  afterEach(() => vi.useRealTimers())

  it('学习数据加载完成前不开放偏好表单', () => {
    renderPreferences({ dataLoading: true })
    expect(screen.getByText('正在读取练习偏好')).toBeInTheDocument()
    expect(screen.queryByLabelText('默认科目')).not.toBeInTheDocument()
  })

  it('保存默认科目和抽题数量，并明确同步语义', async () => {
    const user = userEvent.setup()
    const { savePracticePreferences } = renderPreferences()
    await user.selectOptions(screen.getByLabelText('默认科目'), 'auditing')
    await user.selectOptions(screen.getByLabelText('默认抽题数量'), '50')
    await user.click(screen.getByRole('button', { name: '保存练习偏好' }))
    expect(savePracticePreferences).toHaveBeenCalledWith({ default_subject_id: 'auditing', default_question_count: 50 })
    expect(await screen.findByRole('status')).toHaveTextContent('练习偏好已保存，将自动同步')
  })

  it('远端偏好晚到时更新未编辑表单，但不覆盖用户修改', async () => {
    const user = userEvent.setup()
    const value = createLearningValue({ savePracticePreferences: vi.fn() })
    const view = (next: LearningContextValue) => <MemoryRouter><LearningContext.Provider value={next}><PracticePreferencesSettings /></LearningContext.Provider></MemoryRouter>
    const { rerender } = render(view(value))
    const projection = { ...emptyProjection, practicePreferences: { default_subject_id: 'auditing' as const, default_question_count: 50 as const } }
    rerender(view({ ...value, projection }))
    expect(screen.getByLabelText('默认科目')).toHaveValue('auditing')
    expect(screen.getByLabelText('默认抽题数量')).toHaveValue('50')

    await user.selectOptions(screen.getByLabelText('默认科目'), 'taxation')
    rerender(view({ ...value, projection: { ...emptyProjection, practicePreferences: { default_subject_id: 'strategy', default_question_count: 200 } } }))
    expect(screen.getByLabelText('默认科目')).toHaveValue('taxation')
  })

  it('回显已同步偏好，保存失败时给出错误', async () => {
    const user = userEvent.setup()
    const savePracticePreferences = vi.fn().mockRejectedValue(new Error('存储不可用'))
    renderPreferences({
      savePracticePreferences,
      projection: { ...emptyProjection, practicePreferences: { default_subject_id: 'taxation', default_question_count: 100 } },
    })
    expect(screen.getByLabelText('默认科目')).toHaveValue('taxation')
    expect(screen.getByLabelText('默认抽题数量')).toHaveValue('100')
    await user.click(screen.getByRole('button', { name: '保存练习偏好' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('存储不可用')
  })

  it('显示考试状态、未设置引导及实用快捷入口', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T04:00:00Z'))
    renderPreferences({
      projection: {
        ...emptyProjection,
        plans: {
          plan: { plan_id: '00000000-0000-4000-8000-000000000001', exam_date: '2026-12-07', subject_ids: ['accounting'], daily_new_questions: 20, daily_review_questions: 20, plan_version: 1, exam_schedule: [] },
        },
      },
    })
    expect(screen.getByText('今天是目标考试日')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '开始练习' })).toHaveAttribute('href', '/practice')
    expect(screen.getByRole('link', { name: '个人错题集' })).toHaveAttribute('href', '/review?type=wrong')
    expect(screen.getByRole('link', { name: '收藏' })).toHaveAttribute('href', '/review?type=favorites')
    expect(screen.getByRole('link', { name: '学习计划' })).toHaveAttribute('href', '/plan')
    expect(screen.getByRole('link', { name: '学习统计' })).toHaveAttribute('href', '/stats')
  })

  it('没有学习计划时引导先设置目标', () => {
    renderPreferences()
    expect(screen.getByText('尚未设置目标考试日')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '设置学习计划' })).toHaveAttribute('href', '/plan')
  })
})

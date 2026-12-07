import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { Plan } from '@/domain/events.ts'
import { DashboardPage } from '@/features/home/dashboard-page.tsx'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { ids } from '../domain/fixtures.ts'
import { createLearningValue, emptyProjection, testManifest } from './page-test-utils.ts'

const plan: Plan = {
  plan_id: ids.plan,
  exam_date: '2027-08-20',
  subject_ids: ['accounting', 'taxation'],
  daily_new_questions: 10,
  daily_review_questions: 5,
  plan_version: 1,
  exam_schedule: [],
}

function renderDashboard(saved: Plan | null) {
  const projection = {
    ...emptyProjection,
    plans: saved ? { [saved.plan_id]: saved } : {},
  }
  render(
    <MemoryRouter>
      <LearningContext.Provider value={createLearningValue({ projection })}>
        <DashboardPage />
      </LearningContext.Provider>
    </MemoryRouter>,
  )
}

describe('个人学习首页', () => {
  it('没有计划时先显示目标科目设置', () => {
    renderDashboard(null)

    expect(screen.getByRole('heading', { name: '选择目标科目' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存并开始' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '今日学习' })).not.toBeInTheDocument()
  })

  it('只展示目标科目及其进度、正确率和练习入口', () => {
    renderDashboard(plan)

    expect(screen.getByRole('heading', { name: '目标科目进度' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '六科进度' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '管理科目' })).toBeInTheDocument()
    expect(screen.queryByText('经济法')).not.toBeInTheDocument()

    const accounting = screen.getByText('会计', { selector: 'h3' }).closest('section')
    expect(accounting).not.toBeNull()
    const card = within(accounting!)
    const total = testManifest.questions.filter((question) => question.subject_id === 'accounting').length
    expect(card.getByRole('progressbar', { name: '会计题库覆盖率', hidden: true })).toHaveAttribute('aria-valuemax', String(total))
    expect(card.getByText(`0 / ${total} 题`)).toBeInTheDocument()
    expect(card.getByText('客观题正确率')).toBeInTheDocument()
    expect(card.getByText('—')).toBeInTheDocument()
    expect(card.getByText('未掌握 0 题')).toBeInTheDocument()
    expect(card.getByRole('link', { name: '练习会计' })).toHaveAttribute('href', '/practice?subject=accounting')
  })
})

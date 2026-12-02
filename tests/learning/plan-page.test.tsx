import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { LearningContext } from '@/features/learning/learning-context.ts'
import { PlanPage } from '@/features/plan/plan-page.tsx'
import { createLearningValue } from './page-test-utils.ts'

function renderPlan(savePlan = vi.fn()) {
  const value = createLearningValue({ savePlan })
  render(<LearningContext.Provider value={value}><PlanPage /></LearningContext.Provider>)
  return { savePlan }
}

describe('学习计划页面', () => {
  it('拒绝超出每日上限的输入并显示错误语义', async () => {
    const user = userEvent.setup()
    const { savePlan } = renderPlan()

    const input = screen.getByLabelText('每日新题')
    await user.clear(input)
    await user.type(input, '101')
    await user.click(screen.getByRole('button', { name: '保存计划' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('每日新题不能超过 100')
    expect(savePlan).not.toHaveBeenCalled()
  })

  it('保存失败显示错误，成功显示状态', async () => {
    const user = userEvent.setup()
    const savePlan = vi.fn().mockRejectedValueOnce(new Error('存储不可用')).mockResolvedValueOnce(undefined)
    renderPlan(savePlan)

    await user.click(screen.getByRole('button', { name: '保存计划' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('存储不可用')
    await user.click(screen.getByRole('button', { name: '保存计划' }))
    expect(await screen.findByRole('status')).toHaveTextContent('学习计划已保存')
  })
})

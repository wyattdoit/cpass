import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Plan } from '@/domain/events.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { DEFAULT_PLAN_ID, today } from '@/features/learning/question-utils.ts'
import { SubjectSettings } from '@/features/home/subject-settings.tsx'
import { createLearningValue, testManifest } from './page-test-utils.ts'

const savedPlan: Plan = {
  plan_id: DEFAULT_PLAN_ID,
  exam_date: '2027-08-20',
  subject_ids: ['accounting'],
  daily_new_questions: 17,
  daily_review_questions: 9,
  plan_version: 4,
  exam_schedule: [],
}

function renderSettings(saved: Plan | null, savePlan = vi.fn(async () => {})) {
  const value = createLearningValue({ savePlan })
  render(
    <LearningContext.Provider value={value}>
      <SubjectSettings manifest={testManifest} saved={saved} />
    </LearningContext.Provider>,
  )
  return savePlan
}

describe('首页目标科目设置', () => {
  it('首次选择科目后用现有默认值创建计划', async () => {
    const user = userEvent.setup()
    const savePlan = renderSettings(null)

    await user.click(screen.getByLabelText('会计'))
    await user.click(screen.getByLabelText('税法'))
    await user.click(screen.getByRole('button', { name: '保存并开始' }))

    expect(savePlan).toHaveBeenCalledExactlyOnceWith({
      plan_id: DEFAULT_PLAN_ID,
      exam_date: today(),
      subject_ids: ['accounting', 'taxation'],
      daily_new_questions: 10,
      daily_review_questions: 5,
      plan_version: 1,
      exam_schedule: testManifest.exams.map((exam) => ({ exam_id: exam.exam_id, scheduled_date: today() })),
    })
  })

  it('首次未选择科目时不保存并显示明确错误', async () => {
    const user = userEvent.setup()
    const savePlan = renderSettings(null)

    await user.click(screen.getByRole('button', { name: '保存并开始' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('至少选择一个目标科目')
    expect(savePlan).not.toHaveBeenCalled()
  })

  it('管理科目只修改科目和版本并保留其他计划设置', async () => {
    const user = userEvent.setup()
    const savePlan = renderSettings(savedPlan)

    await user.click(screen.getByRole('button', { name: '管理科目' }))
    const dialog = screen.getByRole('dialog', { name: '管理目标科目' })
    expect(dialog).toBeInTheDocument()
    await user.click(screen.getByLabelText('会计'))
    await user.click(screen.getByLabelText('税法'))
    await user.click(screen.getByRole('button', { name: '保存科目' }))

    expect(savePlan).toHaveBeenCalledExactlyOnceWith({
      ...savedPlan,
      subject_ids: ['taxation'],
      plan_version: 5,
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('保存失败时保留弹窗并显示错误', async () => {
    const user = userEvent.setup()
    renderSettings(savedPlan, vi.fn(async () => { throw new Error('同步失败') }))

    await user.click(screen.getByRole('button', { name: '管理科目' }))
    await user.click(screen.getByRole('button', { name: '保存科目' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('同步失败')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

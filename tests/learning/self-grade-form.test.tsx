import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { LearningContext } from '@/features/learning/learning-context.ts'
import { SelfGradeForm } from '@/features/practice/self-grade-form.tsx'
import { submitted } from '../domain/fixtures.ts'
import { createLearningValue, testBank } from './page-test-utils.ts'

const question = testBank.questions.find((record) => record.question.type === 'subjective')?.question
if (!question || question.type !== 'subjective') throw new Error('missing subjective fixture')
const attempt = submitted({ aggregate_id: question.id, payload: { question_type: 'subjective', answer: { text: '测试答案' }, correct: null, score: 0 } })

describe('主观题自评', () => {
  it('全文匹配时可填入建议分数，保存前只修改表单', async () => {
    const user = userEvent.setup()
    const submitSelfGrade = vi.fn()
    const value = createLearningValue({ submitSelfGrade })
    const matching = submitted({ payload: { answer: { text: `  ${question.reference_answer}\r\n` } } })
    render(<LearningContext.Provider value={value}><SelfGradeForm attempt={matching} question={question} existing={null} /></LearningContext.Provider>)

    await user.click(screen.getByRole('button', { name: '填入建议分数' }))
    expect(submitSelfGrade).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: `保存自评（${question.max_score} / ${question.max_score} 分）` }))
    expect(submitSelfGrade).toHaveBeenCalledWith(matching, question.rubric.map(({ id, score }) => ({ rubric_id: id, score })))
  })

  it('区分保存错误与成功反馈', async () => {
    const user = userEvent.setup()
    const submitSelfGrade = vi.fn().mockRejectedValueOnce(new Error('保存失败')).mockResolvedValueOnce(undefined)
    const value = createLearningValue({ submitSelfGrade })
    render(<LearningContext.Provider value={value}><SelfGradeForm attempt={attempt} question={question} existing={null} /></LearningContext.Provider>)

    expect(screen.queryByRole('button', { name: '填入建议分数' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /保存自评/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
    await user.click(screen.getByRole('button', { name: /保存自评/ }))
    expect(await screen.findByRole('status')).toHaveTextContent('自评已保存')
  })

  it('填入 AI 建议分和理由，由用户修改后保存', async () => {
    const user = userEvent.setup()
    const submitSelfGrade = vi.fn()
    const requestAiGrade = vi.fn().mockResolvedValue(question.rubric.map(({ id, score }, index) => ({
      rubric_id: id,
      score: index === 0 ? score : 0,
      reason: `评分理由 ${index + 1}`,
    })))
    const value = createLearningValue({ submitSelfGrade, requestAiGrade })
    render(<LearningContext.Provider value={value}><SelfGradeForm attempt={attempt} question={question} existing={null} /></LearningContext.Provider>)

    await user.click(screen.getByRole('button', { name: 'AI 批改' }))
    expect(await screen.findByText(/评分理由 1/)).toBeVisible()
    expect(requestAiGrade).toHaveBeenCalledOnce()
    expect(requestAiGrade).toHaveBeenCalledWith(question, '测试答案')
    expect(submitSelfGrade).not.toHaveBeenCalled()
    const [firstScore] = screen.getAllByRole('spinbutton')
    expect(firstScore).toHaveValue(question.rubric[0]?.score)
    expect(firstScore).toHaveAccessibleDescription(/评分理由 1/)
    await user.clear(firstScore!)
    await user.click(screen.getByRole('button', { name: `保存自评（0 / ${question.max_score} 分）` }))
    expect(submitSelfGrade).toHaveBeenCalledWith(attempt, question.rubric.map(({ id }) => ({ rubric_id: id, score: 0 })))
  })

  it('批改失败时保留用户已经填写的分数', async () => {
    const user = userEvent.setup()
    const requestAiGrade = vi.fn().mockRejectedValue(new Error('今日 AI 批改次数已用完'))
    const value = createLearningValue({ requestAiGrade })
    render(<LearningContext.Provider value={value}><SelfGradeForm attempt={attempt} question={question} existing={null} /></LearningContext.Provider>)
    const [firstScore] = screen.getAllByRole('spinbutton')
    await user.clear(firstScore!)
    await user.type(firstScore!, '1')
    await user.click(screen.getByRole('button', { name: 'AI 批改' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('今日 AI 批改次数已用完')
    expect(firstScore).toHaveValue(1)
    expect(screen.getByRole('button', { name: /保存自评/ })).toBeEnabled()
  })

  it('沿用草稿批改结果，只在用户确认时保存自评', async () => {
    const user = userEvent.setup()
    const requestAiGrade = vi.fn()
    const submitSelfGrade = vi.fn()
    const value = createLearningValue({ requestAiGrade, submitSelfGrade })
    const results = question.rubric.map(({ id, score }) => ({ rubric_id: id, score, reason: '草稿已批改' }))
    render(
      <LearningContext.Provider value={value}>
        <SelfGradeForm attempt={attempt} question={question} existing={null} draftGrade={{ status: 'ready', answer: '测试答案', results }} />
      </LearningContext.Provider>,
    )

    expect(screen.queryByRole('button', { name: 'AI 批改' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('spinbutton').map((input) => (input as HTMLInputElement).valueAsNumber)).toEqual(results.map(({ score }) => score))
    expect(submitSelfGrade).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /保存自评/ }))
    expect(submitSelfGrade).toHaveBeenCalledExactlyOnceWith(attempt, results.map(({ rubric_id, score }) => ({ rubric_id, score })))
    expect(requestAiGrade).not.toHaveBeenCalled()
  })
})

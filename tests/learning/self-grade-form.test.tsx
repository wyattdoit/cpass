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
})

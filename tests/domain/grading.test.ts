import { gradeAttempt, gradeExam, gradeSelfAssessment } from '@/domain/grading'

describe('grading', () => {
  it('strictly grades single and set-semantics multiple choice', () => {
    expect(gradeAttempt({ question_type: 'single_choice', max_score: 2, answer: { selected_option: 'A' } }, { answer: 'A' })).toEqual({ correct: true, score: 2 })
    expect(gradeAttempt({ question_type: 'multiple_choice', max_score: 4, answer: { selected_options: ['B', 'A'] } }, { answer: ['A', 'B'] })).toEqual({ correct: true, score: 4 })
    expect(gradeAttempt({ question_type: 'multiple_choice', max_score: 4, answer: { selected_options: ['A'] } }, { answer: ['A', 'B'] }).score).toBe(0)
  })
  it('keeps subjective self assessment separate', () => {
    expect(gradeSelfAssessment(10, 7, [{ rubric_id: 'r', score: 7 }])).toEqual({ score: 7, ratio: 0.7 })
    expect(() => gradeSelfAssessment(10, 11, [])).toThrow()
  })
  it('scores an exam with blank answers as zero without reducing full marks', () => {
    expect(gradeExam([
      { question_id: 'a', question_type: 'single_choice', max_score: 10, answer: { selected_option: 'A' }, correct_answer: 'A' },
      { question_id: 'b', question_type: 'single_choice', max_score: 10, answer: null, correct_answer: 'A' },
      { question_id: 'c', question_type: 'subjective', max_score: 10, answer: { text: '  ' } },
    ])).toMatchObject({ score: 10, max_score: 30, answered: 1, unanswered: ['b', 'c'], pending_self_grading: 0 })
  })
  it('treats an empty multiple choice selection as unanswered', () => {
    expect(gradeExam([{ question_id: 'd', question_type: 'multiple_choice', max_score: 10, answer: { selected_options: [] }, correct_answer: ['A'] }])).toMatchObject({ answered: 0, unanswered: ['d'], score: 0, max_score: 10 })
  })
})

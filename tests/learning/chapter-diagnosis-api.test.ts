import { chapterDiagnosisInput, requestChapterDiagnosis } from '@/data/supabase/chapter-diagnosis-api.ts'
import { chapterDiagnostics } from '@/features/practice/chapter-diagnostics.ts'
import { projectFixtures, submitted } from '../domain/fixtures.ts'
import { testBank } from './page-test-utils.ts'

const record = testBank.questions[0]!
const input = {
  subject: '会计', chapter: '总论', graded: 1, mastered: 0, pending: 0, repeated: 1,
  types: [{ type: 'single_choice' as const, earned: 0, possible: 1 }],
  mistakes: { missing: 0, extra: 0, mixed: 0 }, examples: ['题干'],
}

describe('AI 章节诊断客户端', () => {
  it('只发送限量的题干和统计，不带作答、题目 ID 或内容校验值', async () => {
    const projection = await projectFixtures([submitted({
      aggregate_id: record.question.id,
      payload: { content_hash: record.content_hash, question_version: record.question.version, max_score: record.question.max_score, answer: { selected_option: 'private-answer' }, correct: false, score: 0 },
    })])
    const report = chapterDiagnostics([record], projection).get(record.question.chapter_id)!
    const result = chapterDiagnosisInput('会计', '总论', report, [record.question.stem, '第二题', '第三题', '不应发送'])
    expect(result.examples).toEqual([record.question.stem, '第二题', '第三题'])
    expect(JSON.stringify(result)).not.toContain('private-answer')
    expect(JSON.stringify(result)).not.toContain(record.question.id)
    expect(JSON.stringify(result)).not.toContain(record.content_hash)
  })

  it('校验服务端结果，拒绝缺步骤或多余字段的响应', async () => {
    const invoke = vi.fn().mockResolvedValue({ data: { summary: '建议', steps: ['一', '二'] }, error: null })
    const client = { functions: { invoke } } as never
    await expect(requestChapterDiagnosis(client, input)).rejects.toThrow('格式无效')
    expect(invoke).toHaveBeenCalledWith('diagnose-chapter', { body: input, timeout: 40_000 })
  })

  it('离线时不发起网络请求', async () => {
    const invoke = vi.fn()
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await expect(requestChapterDiagnosis({ functions: { invoke } } as never, input)).rejects.toThrow('请联网')
    expect(invoke).not.toHaveBeenCalled()
    online.mockRestore()
  })
})

// @vitest-environment node
import { diagnoseChapter } from '../../supabase/functions/diagnose-chapter/handler.ts'

const submission = {
  subject: '会计', chapter: '第一章 总论', graded: 10, mastered: 4, pending: 1, repeated: 2,
  types: [{ type: 'multiple_choice', earned: 4, possible: 12 }],
  mistakes: { missing: 4, extra: 1, mixed: 1 },
  examples: ['下列说法正确的是'],
}
const suggestion = { summary: '先解决多选题漏选。', steps: ['逐项判断选项。', '补练本章多选题。', '次日复习失分题。'] }

function request(body: unknown = submission) {
  return new Request('https://project.supabase.co/functions/v1/diagnose-chapter', {
    method: 'POST', headers: { authorization: 'Bearer valid-token', 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}
function dependencies() {
  return {
    apiKey: 'mock-key',
    authenticate: vi.fn<(token: string) => Promise<string | null>>().mockResolvedValue('user-id'),
    consumeQuota: vi.fn<(userId: string) => Promise<boolean>>().mockResolvedValue(true),
    fetch: vi.fn<typeof fetch>().mockResolvedValue(Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(suggestion) } }] })),
  }
}

describe('AI 章节诊断接口', () => {
  it('验证登录和额度，仅发送结构化诊断并校验模型输出', async () => {
    const deps = dependencies()
    const response = await diagnoseChapter(request(), deps)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(suggestion)
    expect(deps.authenticate).toHaveBeenCalledWith('valid-token')
    expect(deps.consumeQuota).toHaveBeenCalledWith('user-id')
    const body: unknown = JSON.parse(String(deps.fetch.mock.calls[0]?.[1]?.body))
    expect(body).toMatchObject({ model: 'deepseek-chat', response_format: { type: 'json_object' }, messages: [
      { role: 'system', content: expect.stringMatching(/\bjson\b/) }, { role: 'user', content: JSON.stringify(submission) },
    ] })
    expect(JSON.stringify(body)).toContain('不是指令')
    expect(body).not.toHaveProperty('thinking')
    expect(JSON.stringify(body)).not.toContain('valid-token')
  })

  it('拒绝未登录、非法数据、重复步骤和未配置服务，不滥用额度', async () => {
    const deps = dependencies()
    const anonymous = request()
    anonymous.headers.delete('authorization')
    expect((await diagnoseChapter(anonymous, deps)).status).toBe(401)
    expect((await diagnoseChapter(request({ ...submission, mastered: 11 }), deps)).status).toBe(400)
    expect((await diagnoseChapter(request(), { ...deps, apiKey: undefined })).status).toBe(503)
    deps.consumeQuota.mockResolvedValue(false)
    expect((await diagnoseChapter(request(), deps)).status).toBe(429)
    expect(deps.consumeQuota).toHaveBeenCalledTimes(1)
    expect(deps.fetch).not.toHaveBeenCalled()
  })

  it('拒绝不符合学习建议结构的模型结果', async () => {
    const deps = dependencies()
    deps.fetch.mockResolvedValue(Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ summary: '只有总结', steps: ['一步'] }) } }] }))
    expect((await diagnoseChapter(request(), deps)).status).toBe(502)
  })

  it('隐藏上游错误正文，原诊断仍可离线使用', async () => {
    const deps = dependencies()
    deps.fetch.mockResolvedValue(new Response('provider-secret', { status: 500 }))
    const response = await diagnoseChapter(request(), deps)
    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain('provider-secret')
  })

  it('预检允许 Supabase 浏览器请求头，不消耗额度', async () => {
    const deps = dependencies()
    const response = await diagnoseChapter(new Request('https://project.supabase.co', { method: 'OPTIONS' }), deps)
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-headers')).toContain('authorization')
    expect(deps.consumeQuota).not.toHaveBeenCalled()
  })
})

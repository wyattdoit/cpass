// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { gradeSubjective } from '../../supabase/functions/grade-subjective/handler.ts'

const submission = {
  stem: '列式计算 100 元收入减去 60 元成本后的利润。',
  reference_answer: '100 − 60 = 40 元。',
  rubric: [
    { id: 'formula', description: '写出算式', score: 1 },
    { id: 'result', description: '给出结果', score: 1 },
  ],
  answer: '40 元',
}

const suggestion = {
  rubric_results: [
    { rubric_id: 'formula', score: 0, reason: '缺少算式' },
    { rubric_id: 'result', score: 1, reason: '结果正确' },
  ],
}

const modelSuggestion = {
  rubric_results: [
    { ...suggestion.rubric_results[0]!, evidence: [] },
    { ...suggestion.rubric_results[1]!, evidence: ['40 元'] },
  ],
}

function gradingRequest(body: unknown = submission, authorization = 'Bearer valid-user-token') {
  return new Request('https://project.supabase.co/functions/v1/grade-subjective', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function modelResponse(output: unknown) {
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }] })
}

function dependencies() {
  return {
    authenticate: vi.fn<(token: string) => Promise<string | null>>().mockResolvedValue('user-id'),
    consumeQuota: vi.fn<(userId: string) => Promise<boolean>>().mockResolvedValue(true),
    fetch: vi.fn<typeof fetch>().mockImplementation(async () => modelResponse(modelSuggestion)),
    apiKey: 'mock-key',
  }
}

describe('主观题批改接口', () => {
  it('允许浏览器在预检请求中声明 Supabase SDK 请求头', async () => {
    const deps = dependencies()
    const request = new Request('https://project.supabase.co/functions/v1/grade-subjective', { method: 'OPTIONS' })
    const response = await gradeSubjective(request, deps)

    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-headers')?.split(', ')).toEqual(
      expect.arrayContaining(['authorization', 'apikey', 'x-client-info', 'content-type', 'traceparent', 'x-region']),
    )
    expect(deps.authenticate).not.toHaveBeenCalled()
  })

  it('验证登录、按登录账号扣额度并返回逐项建议', async () => {
    const deps = dependencies()
    const response = await gradeSubjective(gradingRequest(), deps)

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual(suggestion)
    expect(deps.authenticate).toHaveBeenCalledWith('valid-user-token')
    expect(deps.consumeQuota).toHaveBeenCalledWith('user-id')
    expect(deps.fetch).toHaveBeenCalledWith('https://api.deepseek.com/chat/completions', expect.objectContaining({ method: 'POST' }))
    const body: unknown = JSON.parse(String(deps.fetch.mock.calls[0]?.[1]?.body))
    expect(body).not.toHaveProperty('thinking')
    expect(body).toMatchObject({
      model: 'deepseek-chat',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: expect.stringMatching(/\bjson\b/) },
        { role: 'user', content: JSON.stringify(submission) },
      ],
    })
  })

  it('拒绝未认证用户且不扣额度', async () => {
    const deps = dependencies()
    deps.authenticate.mockResolvedValue(null)

    expect((await gradeSubjective(gradingRequest(), deps)).status).toBe(401)
    expect(deps.consumeQuota).not.toHaveBeenCalled()
    expect(deps.fetch).not.toHaveBeenCalled()
  })

  it('拒绝缺少登录凭证的请求', async () => {
    const deps = dependencies()
    const request = gradingRequest()
    request.headers.delete('authorization')

    expect((await gradeSubjective(request, deps)).status).toBe(401)
    expect(deps.authenticate).not.toHaveBeenCalled()
    expect(deps.consumeQuota).not.toHaveBeenCalled()
    expect(deps.fetch).not.toHaveBeenCalled()
  })

  it.each([
    { name: '未提供引用', evidence: [] },
    { name: '把参考答案当作作答', evidence: ['100 − 60', '40 元'] },
  ])('不给缺少作答原文依据的项目加分（$name）', async ({ evidence }) => {
    const deps = dependencies()
    deps.fetch.mockImplementation(async () => modelResponse({
      rubric_results: [
        { rubric_id: 'formula', score: 1, reason: '写出了完整算式', evidence },
        modelSuggestion.rubric_results[1],
      ],
    }))

    const response = await gradeSubjective(gradingRequest(), deps)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ rubric_results: [
      { rubric_id: 'formula', score: 0, reason: expect.stringContaining('作答原文') },
      suggestion.rubric_results[1],
    ] })
  })

  it('Key 未配置或额度已用完时不请求模型', async () => {
    const deps = dependencies()
    const unconfigured = await gradeSubjective(gradingRequest(), { ...deps, apiKey: undefined })
    expect(unconfigured.status).toBe(503)
    expect(deps.consumeQuota).not.toHaveBeenCalled()

    deps.consumeQuota.mockResolvedValue(false)
    expect((await gradeSubjective(gradingRequest(), deps)).status).toBe(429)
    expect(deps.fetch).not.toHaveBeenCalled()
  })

  it('拒绝实际字节超限的请求且不扣额度', async () => {
    const deps = dependencies()
    const response = await gradeSubjective(gradingRequest({ ...submission, answer: '答'.repeat(30_000) }), deps)

    expect(response.status).toBe(413)
    expect(deps.consumeQuota).not.toHaveBeenCalled()
  })

  it.each([
    { name: '超出分值', rubric_results: [{ rubric_id: 'formula', score: 2, reason: '超分' }, suggestion.rubric_results[1]] },
    { name: '重复评分点', rubric_results: [{ rubric_id: 'result', score: 0, reason: '重复' }, suggestion.rubric_results[1]] },
    { name: '缺少评分点', rubric_results: [suggestion.rubric_results[1]] },
  ])('拒绝非法结果（$name）', async ({ rubric_results }) => {
    const deps = dependencies()
    deps.fetch.mockImplementation(async () => modelResponse({ rubric_results }))
    const response = await gradeSubjective(gradingRequest(), deps)

    expect(response.status).toBe(502)
    await expect(response.json()).resolves.toEqual({ message: expect.any(String) })
  })

  it('隐藏模型服务商返回的原始错误正文', async () => {
    const deps = dependencies()
    deps.fetch.mockResolvedValue(new Response('provider-only information', { status: 401 }))
    const response = await gradeSubjective(gradingRequest(), deps)

    expect(response.status).toBe(502)
    expect(await response.text()).not.toContain('provider-only information')
  })
})

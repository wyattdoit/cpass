import { corsHeaders as supabaseCorsHeaders } from '@supabase/supabase-js/cors'
import { z } from 'zod'

const maxBodyBytes = 4096
const headers = {
  ...supabaseCorsHeaders,
  'Access-Control-Allow-Headers': supabaseCorsHeaders['Access-Control-Allow-Headers'] + ', x-region',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

const usernameSchema = z.string().trim().regex(/^[A-Za-z0-9_\-\p{Script=Han}]{3,32}$/u).toLowerCase()
const requestSchema = z.strictObject({
  action: z.enum(['sign-in', 'sign-up', 'set-password']),
  username: usernameSchema,
  password: z.string().min(1).refine((password) => new TextEncoder().encode(password).length <= 72),
})

interface Tokens {
  access_token: string
  refresh_token: string
}

interface Dependencies {
  findEmail(username: string): Promise<string | null>
  reserveRegistration(): Promise<boolean>
  createAccount(username: string, password: string): Promise<string>
  signIn(email: string, password: string): Promise<Tokens>
  setPassword(token: string, username: string, password: string): Promise<void>
}

export class CredentialError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers })
}

async function readCredentials(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxBodyBytes) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let body = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBodyBytes) return null
      body += decoder.decode(value, { stream: true })
    }
    const parsed = requestSchema.safeParse(JSON.parse(body + decoder.decode()))
    if (!parsed.success) return null
    const credentials = parsed.data
    if (credentials.action !== 'sign-in' && Array.from(credentials.password).length < 8) return null
    return credentials
  } catch {
    return null
  } finally {
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export async function accountCredentials(request: Request, deps: Dependencies): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return json({ message: '请使用 POST 提交请求。' }, 405)

  const credentials = await readCredentials(request)
  if (!credentials) return json({ message: '请填写有效的用户名和密码。' }, 400)
  const { action, username, password } = credentials

  try {
    if (action === 'set-password') {
      const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
      if (!token) return json({ message: '请先登录，再设置用户名和密码。' }, 401)
      await deps.setPassword(token, username, password)
      return json({ username })
    }

    if (action === 'sign-in') {
      const email = await deps.findEmail(username)
      if (!email) return json({ message: '用户名或密码错误。' }, 401)
      return json(await deps.signIn(email, password))
    }

    if (!await deps.reserveRegistration()) return json({ message: '注册请求过多，请稍后再试。' }, 429)
    const email = await deps.createAccount(username, password)
    try {
      return json(await deps.signIn(email, password))
    } catch {
      return json({ message: '账号已创建，请使用用户名和密码登录。' }, 503)
    }
  } catch (error) {
    if (error instanceof CredentialError) return json({ message: error.message }, error.status)
    console.error('Account credentials service failed')
    return json({ message: '账号服务暂时无法使用，请稍后再试。' }, 503)
  }
}

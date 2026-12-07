import { useId, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Input } from '@/components/ui/Input.tsx'

const labels = {
  login: { password: '密码', submit: '登录', pending: '正在登录…' },
  register: { password: '密码', submit: '注册', pending: '正在注册…' },
  settings: { password: '新密码', submit: '保存登录设置', pending: '正在保存…' },
}

const usernameHint = '3 到 32 个字符，可使用中文、英文字母、数字、下划线和连字符。'

function newChallenge() {
  const operand = () => 1 + Math.floor(Math.random() * 9)
  return { left: operand(), right: operand() }
}

interface PasswordCredentialsFormProps {
  mode: keyof typeof labels
  initialUsername?: string | undefined
  disabled?: boolean
  actions?: ReactNode
  onSave(username: string, password: string): Promise<void>
}

export function PasswordCredentialsForm({ mode, initialUsername = '', disabled, actions, onSave }: PasswordCredentialsFormProps) {
  const id = useId()
  const [username, setUsername] = useState<string>()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [challenge, setChallenge] = useState(() => mode === 'register' ? newChallenge() : null)
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const usernameValue = username ?? initialUsername
  const isNewPassword = mode !== 'login'
  const label = labels[mode]

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || disabled) return
    setError('')
    setSaved(false)
    if (isNewPassword && password !== confirmation) {
      setError('两次输入的密码不一致。')
      return
    }
    if (challenge && answer.trim() !== String(challenge.left + challenge.right)) {
      setError('验证码答案不正确，请再试一次。')
      return
    }

    setBusy(true)
    try {
      await onSave(usernameValue.trim(), password)
      setSaved(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '请求未完成，请重试。')
    } finally {
      setBusy(false)
      setPassword('')
      setConfirmation('')
      if (challenge) {
        setAnswer('')
        setChallenge(newChallenge())
      }
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={disabled || busy} className="grid gap-4">
        <Input
          id={id + '-username'}
          name="username"
          label="登录用户名"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={usernameValue}
          onChange={(event) => setUsername(event.target.value)}
          {...(isNewPassword ? { hint: usernameHint } : {})}
        />
        <Input
          id={id + '-password'}
          name="password"
          type="password"
          label={label.password}
          autoComplete={isNewPassword ? 'new-password' : 'current-password'}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          {...(isNewPassword ? { hint: '至少 8 个字符。', minLength: 8 } : {})}
        />
        {isNewPassword && (
          <Input
            id={id + '-confirmation'}
            name="confirmation"
            type="password"
            label={mode === 'settings' ? '确认新密码' : '确认密码'}
            autoComplete="new-password"
            required
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        )}
        {challenge && (
          <Input
            id={id + '-captcha'}
            name="captcha"
            label="验证码"
            inputMode="numeric"
            autoComplete="off"
            required
            hint={`计算 ${challenge.left} + ${challenge.right}`}
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
          />
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {mode === 'settings' && saved && <p role="status" className="text-sm text-slate-700">登录设置已保存。</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{busy ? label.pending : label.submit}</Button>
          {actions}
        </div>
      </fieldset>
    </form>
  )
}

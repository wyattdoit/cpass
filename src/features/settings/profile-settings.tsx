import { useState } from 'react'
import type { FormEvent } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Input } from '@/components/ui/Input.tsx'
import { AccountAvatar } from '@/features/auth/account-avatar.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'

export function ProfileSettings() {
  const { avatarVariant, displayName, offline, randomizeAvatar, saveDisplayName } = useAuth()
  const [draft, setDraft] = useState<string>()
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()
  const [saving, setSaving] = useState(false)
  const name = draft ?? displayName ?? ''

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || offline) return
    setSaving(true)
    setFeedback(undefined)
    try {
      await saveDisplayName(name)
      setDraft(undefined)
      setFeedback({ error: false, text: '用户名已保存' })
    } catch (cause) {
      setFeedback({ error: true, text: cause instanceof Error ? cause.message : '暂时无法保存用户名，请重试。' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card title="个人资料">
      <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
        <div className="flex items-center gap-3">
          <AccountAvatar variant={avatarVariant} large />
          <Button type="button" variant="secondary" onClick={randomizeAvatar}>换个头像</Button>
        </div>
        <div className="max-w-md">
          <Input id="profile-display-name" label="用户名" hint="显示在顶部导航，最多 32 个字符。" value={name} maxLength={32} required disabled={offline || saving} onChange={(event) => {
            setDraft(event.target.value)
            setFeedback(undefined)
          }} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={offline || saving || !name.trim() || name.trim() === displayName}>
            {saving ? '正在保存…' : '保存用户名'}
          </Button>
          {offline && <p className="text-sm text-slate-600">联网后可修改用户名。</p>}
          {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-sm text-red-700' : 'text-sm text-slate-700'}>{feedback.text}</p>}
        </div>
      </form>
    </Card>
  )
}

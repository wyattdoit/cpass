import { useState } from 'react'
import type { FormEvent } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Dialog } from '@/components/ui/Dialog.tsx'
import { Input } from '@/components/ui/Input.tsx'
import { AccountAvatar } from '@/features/auth/account-avatar.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'
import { avatarGroups } from '@/features/auth/avatar.ts'

export function ProfileSettings() {
  const { avatar, displayName, offline, selectAvatar, saveDisplayName } = useAuth()
  const [avatarOpen, setAvatarOpen] = useState(false)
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
          <AccountAvatar avatar={avatar} large />
          <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setAvatarOpen(true)}>换个头像</Button>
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
      <Dialog open={avatarOpen} onClose={() => setAvatarOpen(false)} title="选择头像">
        <div className="grid gap-4">
          {avatarGroups.map(({ name, ids }) => (
            <section key={name} aria-label={name}>
              <h3 className="mb-2 text-sm font-semibold text-violet-950">{name}</h3>
              <div className="grid max-w-80 grid-cols-4 gap-2">
                {ids.map((id, index) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={`${name} ${index + 1}`}
                    aria-pressed={avatar === id}
                    className="relative grid min-h-14 place-items-center rounded-xl hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-violet-700 aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-violet-700"
                    onClick={() => {
                      selectAvatar(id)
                      setAvatarOpen(false)
                    }}
                  >
                    <AccountAvatar avatar={id} large />
                    {avatar === id && <span aria-hidden="true" className="absolute right-0 bottom-0 grid size-5 place-items-center rounded-full bg-violet-700 text-xs text-white">✓</span>}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </Dialog>
    </Card>
  )
}

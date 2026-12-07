import { Card } from '@/components/ui/Card.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'
import { PasswordCredentialsForm } from '@/features/auth/password-credentials-form.tsx'

export function PasswordSettings() {
  const { loginUsername, offline, isAnonymous, savePassword } = useAuth()
  if (!savePassword || isAnonymous) return null

  return (
    <Card title="用户名与密码">
      {offline && <p className="mb-4 text-sm text-slate-600">联网后可修改登录设置。</p>}
      <PasswordCredentialsForm mode="settings" initialUsername={loginUsername} disabled={offline} onSave={savePassword} />
    </Card>
  )
}

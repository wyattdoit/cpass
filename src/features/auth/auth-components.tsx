import { useCallback, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

import { useAppConfig } from '@/app/config.ts'
import { Button } from '@/components/ui/Button.tsx'
import type { SyncEngine } from '@/data/sync/sync-engine.ts'

import { useAuth } from './auth-context.ts'
import { PasswordCredentialsForm } from './password-credentials-form.tsx'

export function LoginPanel() {
  const auth = useAuth()
  const [registering, setRegistering] = useState(false)
  const saveCredentials = registering ? auth.signUpWithPassword : auth.signInWithPassword
  const busy = auth.status === 'authenticating' || auth.status === 'loading'
  const githubLogin = (
    <Button variant={saveCredentials ? 'secondary' : 'primary'} disabled={busy} onClick={() => { void auth.login() }}>
      {auth.status === 'authenticating' ? '正在跳转 GitHub' : '使用 GitHub 登录'}
    </Button>
  )

  return (
    <div>
      <h2 className="text-lg font-bold text-violet-950">{registering ? '注册 CPA PASS' : '登录 CPA PASS'}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">登录后可保存学习进度，并在不同设备间同步。</p>
      {auth.error && <p className="mt-3 text-sm text-red-700" role="alert">{auth.error}</p>}
      <div className="mt-4">
        {saveCredentials ? (
          <PasswordCredentialsForm key={registering ? 'register' : 'login'} mode={registering ? 'register' : 'login'} disabled={busy} onSave={saveCredentials}
            actions={<>
              {auth.signUpWithPassword && auth.signInWithPassword && (
                <Button variant="secondary" onClick={() => setRegistering(!registering)}>{registering ? '返回登录' : '注册账号'}</Button>
              )}
              {!registering && githubLogin}
            </>} />
        ) : githubLogin}
        {(auth.status === 'error' || auth.error) && <Button className="mt-2" variant="secondary" onClick={() => { void auth.retry() }}>重试验证</Button>}
      </div>
    </div>
  )
}

export function AuthErrorPanel() {
  const auth = useAuth()
  return (
    <div>
      <h2 className="text-lg font-bold text-violet-950">暂时无法进入学习空间</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600" role="alert">{auth.error ?? '账号验证失败，请重试。'}</p>
      <Button className="mt-4" onClick={() => { void auth.retry() }}>重试</Button>
    </div>
  )
}

export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  if (auth.status === 'authenticated') return children
  if (auth.status === 'error') return <AuthErrorPanel />
  if (auth.status === 'loading' || auth.status === 'authenticating') return <p className="text-sm leading-6 text-slate-600" role="status">正在验证登录状态…</p>
  return <LoginPanel />
}

export function AccountPanel() {
  const { isSupabaseConfigured } = useAppConfig()
  if (isSupabaseConfigured) return <AuthGate>{null}</AuthGate>
  return (
    <div>
      <h2 className="text-lg font-bold text-violet-950">云端同步未配置</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">你仍然可以浏览题库和做题练习。访客记录保存在当前浏览器。</p>
    </div>
  )
}

export function SyncStatus() {
  const { sync } = useAuth()
  return sync ? <LiveSyncStatus sync={sync} /> : null
}

function LiveSyncStatus({ sync }: { sync: SyncEngine }) {
  const subscribe = useCallback((listener: () => void) => sync.subscribe(listener), [sync])
  const getSnapshot = useCallback(() => sync.snapshot(), [sync])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)
  const labels = { synced: '已同步', syncing: '同步中', offline: '离线待同步', needs_attention: '同步需要处理' }
  const label = snapshot.status === 'synced' && snapshot.pending > 0 ? '等待上传' : labels[snapshot.status]
  return <span role="status">{label} · 待同步 {snapshot.pending}</span>
}

import { useCallback, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import type { SyncEngine } from '@/data/sync/sync-engine.ts'

import { useAuth } from './auth-context.ts'

export function LoginPanel() {
  const auth = useAuth()
  return (
    <Card title="登录 CPA 学习空间">
      <p className="text-sm leading-6 text-slate-600">使用 GitHub 账号登录。完成允许名单验证后，才会打开该账号的本地学习空间。</p>
      {auth.error && <p className="mt-3 text-sm text-red-700" role="alert">{auth.error}</p>}
      <Button className="mt-4" disabled={auth.status === 'authenticating' || auth.status === 'loading'} onClick={() => { void auth.login() }}>
        {auth.status === 'authenticating' ? '正在跳转 GitHub' : '使用 GitHub 登录'}
      </Button>
      {(auth.status === 'error' || auth.error) && <Button className="ml-2" variant="secondary" onClick={() => { void auth.retry() }}>重试验证</Button>}
    </Card>
  )
}

export function NotAllowedPanel() {
  const auth = useAuth()
  return (
    <Card title="账号尚未开通">
      <p role="status">此 GitHub 账号已验证，但不在允许名单中。学习数据空间尚未打开，请联系管理员开通。</p>
      <Button className="mt-4" variant="secondary" onClick={() => { void auth.logout() }}>退出账号</Button>
    </Card>
  )
}

export function AuthErrorPanel() {
  const auth = useAuth()
  return (
    <Card title="暂时无法进入学习空间">
      <p role="alert">{auth.error ?? '账号验证失败，请重试。'}</p>
      <Button className="mt-4" onClick={() => { void auth.retry() }}>重试</Button>
    </Card>
  )
}

export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  if (auth.status === 'authenticated') return children
  if (auth.status === 'not_allowed') return <NotAllowedPanel />
  if (auth.status === 'error') return <AuthErrorPanel />
  if (auth.status === 'loading' || auth.status === 'authenticating') return <p role="status">正在验证登录状态…</p>
  return <LoginPanel />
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
  return <span role="status">{labels[snapshot.status]} · 待同步 {snapshot.pending}</span>
}

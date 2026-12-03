import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Dialog } from '@/components/ui/Dialog.tsx'
import { ProfileSettings } from './profile-settings.tsx'
import { SyncStatus } from '@/features/auth/auth-components.tsx'
import { useAuth } from '@/features/auth/auth-context.ts'
import { BackupService } from '@/data/local/backup.ts'
import type { ImportPreflight } from '@/data/local/backup.ts'
import { useLearning } from '@/features/learning/learning-context.ts'

type SettingsMessage = { kind: 'status' | 'success' | 'error'; text: string }
type Confirmation = 'import' | 'clear' | 'logout' | null

type ConfirmationAction = Exclude<Confirmation, null>

const settingsSections = [
  { id: 'account', label: '账号与同步', search: '' },
  { id: 'offline', label: '离线题库', search: '?section=offline' },
  { id: 'data', label: '学习数据', search: '?section=data' },
] as const

const confirmationTitles: Record<ConfirmationAction, string> = {
  import: '确认导入备份',
  clear: '清理本机学习数据',
  logout: '退出学习账号',
}

const confirmationLabels: Record<ConfirmationAction, string> = {
  import: '确认导入',
  clear: '永久清理本机数据',
  logout: '确认退出',
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function SettingsPage() {
  const [searchParams] = useSearchParams()
  const requestedSection = searchParams.get('section')
  const activeSection = settingsSections.find(({ id }) => id === requestedSection) ?? settingsSections[0]
  const auth = useAuth()
  const { store, manifest, projection, downloads, refreshData, refreshContent } = useLearning()
  const backup = useMemo(() => store ? new BackupService(store) : null, [store])
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [localPending, setPending] = useState(0)
  const [downloaded, setDownloaded] = useState(false)
  const [exportedIds, setExportedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [file, setFile] = useState<File | null>(null)
  const [preflight, setPreflight] = useState<ImportPreflight | null>(null)
  const [message, setMessage] = useState<SettingsMessage | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    if (!store) return
    const [identity, outbox, isDownloaded] = await Promise.all([store.identity(), store.listOutbox(), manifest ? downloads.isDownloaded(manifest.release) : false])
    setDeviceId(identity.device_id)
    setPending(outbox.length)
    setDownloaded(isDownloaded)
  }, [downloads, manifest, store])

  useEffect(() => {
    let active = true
    const timeout = globalThis.setTimeout(() => {
      void refresh().catch((cause: unknown) => {
        if (active) setMessage({ kind: 'error', text: errorMessage(cause) })
      })
    }, 0)
    return () => {
      active = false
      globalThis.clearTimeout(timeout)
    }
  }, [refresh])

  const subscribe = useCallback((listener: () => void) => auth.sync?.subscribe(listener) ?? (() => undefined), [auth.sync])
  const getSnapshot = useCallback(() => auth.sync?.snapshot() ?? null, [auth.sync])
  const syncSnapshot = useSyncExternalStore(subscribe, getSnapshot)
  const pending = syncSnapshot?.pending ?? localPending
  const usedReleases = Object.values(projection?.sessions ?? {}).flatMap((session) => {
    const release = session.final?.bank_release ?? session.checkpoint?.bank_release
    return release ? [release] : []
  })

  const run = async (operation: () => Promise<void>) => {
    setBusy(true)
    setMessage(null)
    try {
      await operation()
      await refresh()
    } catch (cause) {
      setMessage({ kind: 'error', text: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }

  const exportBackup = () => run(async () => {
    if (!backup) throw new Error('学习空间尚未打开')
    const snapshot = await backup.exportBackup()
    const json = JSON.stringify(snapshot)
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `cpa-backup-${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    setExportedIds(new Set(snapshot.events.map((event) => event.event_id)))
    setMessage({ kind: 'success', text: '备份已导出' })
  })

  const checkImport = () => run(async () => {
    if (!backup || !file) throw new Error('请先选择备份文件')
    setPreflight(await backup.preflightImport(file))
  })

  const importBackup = () => run(async () => {
    if (!backup || !file || !preflight) throw new Error('请先完成备份预检')
    const result = await backup.importBackup(file)
    setPreflight(null)
    setFile(null)
    await refreshData()
    setMessage({ kind: 'success', text: `导入完成：新增 ${result.imported} 条，跳过重复 ${result.duplicates} 条` })
  })

  const clearLocalData = () => run(async () => {
    if (!backup) return
    await backup.clearLocalData({ confirmed: true, exportedIds })
    globalThis.location.reload()
  })

  const syncNow = () => run(async () => {
    if (!auth.sync) throw new Error('当前离线或未配置同步')
    await auth.sync.syncNow('manual')
    const result = auth.sync.snapshot()
    if (result.status === 'needs_attention' || result.status === 'offline') {
      throw new Error(result.error ?? '同步尚未完成，请稍后重试')
    }
    setMessage(result.pending > 0
      ? { kind: 'status', text: `仍有 ${result.pending} 条记录待同步` }
      : { kind: 'success', text: '同步已完成' })
  })

  const confirmAction = () => {
    const action = confirmation
    setConfirmation(null)
    if (action === 'import') void importBackup()
    if (action === 'clear') void clearLocalData()
    if (action === 'logout') void run(() => auth.logout())
  }

  const downloadBank = () => run(async () => {
    if (!manifest) return
    await downloads.download(manifest, ({ phase }) => {
      if (phase === 'complete') {
        setMessage({ kind: 'success', text: '题库下载完成' })
      } else {
        setMessage({ kind: 'status', text: phase === 'saving' ? '正在保存题库缓存…' : '正在校验题库…' })
      }
    })
    await refreshContent()
  })

  const clearUnusedCache = () => run(async () => {
    const count = await downloads.clearUnused(usedReleases)
    setMessage({ kind: 'success', text: `已清理 ${count} 个未使用缓存项，活跃与历史会话归档保持不变` })
  })

  return (
    <div className="grid min-w-0 gap-4">
      <h1 className="text-3xl font-bold text-violet-950">设置</h1>
      {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={`glass-panel ${message.kind === 'error' ? 'glass-feedback-error' : 'glass-feedback-success'} rounded-xl p-4 ${message.kind === 'error' ? 'text-red-800' : message.kind === 'success' ? 'text-emerald-900' : 'text-slate-700'}`}>{message.text}</p>}
      <div className="grid gap-4 md:grid-cols-[11rem_minmax(0,1fr)] md:items-start">
        <nav aria-label="设置分类" className="site-nav grid grid-cols-3 gap-1 rounded-2xl p-1 md:grid-cols-1">
          {settingsSections.map(({ id, label, search }) => (
            <Link
              key={id}
              to={{ search }}
              aria-current={id === activeSection.id ? 'page' : undefined}
              className={`site-nav-link flex min-h-11 items-center justify-center rounded-xl px-2 text-center text-sm font-semibold md:justify-start md:px-4 ${id === activeSection.id ? 'site-nav-link-active' : 'text-slate-700'}`}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0">
          <h2 className="sr-only">{activeSection.label}</h2>
          <div hidden={activeSection.id !== 'account'} className="space-y-4">
            <ProfileSettings key={auth.userId} />
            <Card title="账号与设备">
              <div className="grid gap-2 break-all text-sm">
                <p>用户 ID：{auth.userId}</p>
                <p>设备 ID：{deviceId ?? '读取中'}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant={auth.offline ? 'warning' : 'success'}>{auth.offline ? '离线' : '在线'}</Badge>
                  <Badge variant={pending > 0 ? 'warning' : 'success'}>待同步 {pending}</Badge>
                </div>
              </div>
              <Button variant="secondary" className="mt-4" onClick={() => setConfirmation('logout')}>退出此设备</Button>
            </Card>
            <Card title="云端同步">
              <div className="flex flex-wrap items-center gap-3">
                <SyncStatus />
                <span className="text-sm text-slate-600">最近同步：{syncSnapshot?.lastSyncedAt ?? '尚无'}</span>
              </div>
              <p className="mt-2 text-sm leading-6 text-slate-600">页面打开在前台且联网时，每分钟检查一次同步。离线时记录保存在本机，联网后自动同步。</p>
              {syncSnapshot?.error && <p role="alert" className="mt-3 text-red-700">{syncSnapshot.error}</p>}
              <Button className="mt-4" disabled={!auth.sync || busy} onClick={() => void syncNow()}>立即同步</Button>
            </Card>
          </div>
          <div hidden={activeSection.id !== 'offline'}>
            <Card title="题库离线下载">
              <p className="text-sm leading-6 break-all text-slate-600">当前版本：{manifest?.release ?? '加载中'}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {manifest?.subjects.map((subject) => <Badge key={subject.id} variant="info">{subject.name}</Badge>)}
              </div>
              <p role="status" className="mt-3 text-sm">{downloaded ? '当前完整题库已下载，可离线使用。' : '当前完整题库尚未下载。'}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button disabled={!manifest || busy} onClick={() => void downloadBank()}>下载当前题库</Button>
                <Button variant="secondary" disabled={busy} onClick={() => void clearUnusedCache()}>清理未使用缓存</Button>
              </div>
            </Card>
          </div>
          <div hidden={activeSection.id !== 'data'} className="space-y-4">
            <Card title="备份与恢复">
              <div className="space-y-4">
                <div>
                  <h4 className="font-semibold text-violet-950">导出备份</h4>
                  <p className="mt-2 text-sm text-slate-600">备份包含学习记录、待同步记录和题库版本信息。</p>
                  <Button className="mt-4" disabled={!backup || busy} onClick={() => void exportBackup()}>导出 JSON 备份</Button>
                </div>
                <div className="border-t border-violet-100 pt-4">
                  <h4 className="mb-2 font-semibold text-violet-950">导入备份</h4>
                  <input
                    aria-label="选择备份文件"
                    type="file"
                    accept="application/json,.json"
                    onChange={(event) => {
                      setFile(event.target.files?.[0] ?? null)
                      setPreflight(null)
                    }}
                    className="glass-input block min-h-11 w-full max-w-md rounded-xl border p-2"
                  />
                  <div className="mt-4 flex flex-wrap gap-3">
                    <Button variant="secondary" disabled={!file || busy} onClick={() => void checkImport()}>检查备份</Button>
                    <Button disabled={!preflight || busy} onClick={() => setConfirmation('import')}>确认导入</Button>
                  </div>
                  {preflight && (
                    <div role="status" className="glass-well mt-4 rounded-xl p-4 text-sm">
                      <p>文件事件：{preflight.eventCount} 条；新增：{preflight.newEventCount} 条；重复：{preflight.duplicateCount} 条。</p>
                      <p>时间范围：{preflight.from ?? '无'} 至 {preflight.to ?? '无'}</p>
                      <p>大小：{preflight.byteLength} 字节。预检不会修改本地数据。</p>
                    </div>
                  )}
                </div>
              </div>
            </Card>
            <Card title="清理本机学习数据">
              <p className="text-sm leading-6 text-red-800">存在未同步事件时，必须先同步或导出备份。清理不可撤销，不会删除云端事件。</p>
              <Button variant="danger" className="mt-4" disabled={!backup || busy} onClick={() => setConfirmation('clear')}>清理本机数据</Button>
            </Card>
          </div>
        </div>
      </div>
      <Dialog open={confirmation !== null} title={confirmation ? confirmationTitles[confirmation] : ''} onClose={() => setConfirmation(null)}>
        <p className="leading-7">
          {confirmation === 'clear' && '此操作不可撤销，只删除当前账号在这台设备上的学习数据，不会删除云端事件。'}
          {confirmation === 'logout' && '退出会锁定当前账号空间，但保留本机学习数据；再次登录后可以继续使用。'}
          {confirmation === 'import' && `将导入 ${preflight?.newEventCount ?? 0} 条新事件，重复事件会被跳过。预检后的文件才会被读取。`}
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirmation(null)}>取消</Button>
          <Button variant={confirmation === 'clear' ? 'danger' : 'primary'} onClick={confirmAction}>
            {confirmation ? confirmationLabels[confirmation] : ''}
          </Button>
        </div>
      </Dialog>
    </div>
  )
}

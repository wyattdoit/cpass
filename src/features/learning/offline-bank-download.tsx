import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'

import { useLearning } from './learning-context.ts'

const OFFLINE_READY_TIMEOUT_MS = 15_000

async function waitForOfflinePage(): Promise<void> {
  if (!navigator.serviceWorker) throw new Error('当前浏览器不支持离线打开网站。')
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('题库已保存，离线页面尚未就绪。请保持联网并重试。')), OFFLINE_READY_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}

export function OfflineBankDownload({ compact = false }: { compact?: boolean }) {
  const { dataLoading, downloads, manifest, projection } = useLearning()
  const release = manifest?.release
  const fileName = manifest?.files.bank
  const [downloadedRelease, setDownloadedRelease] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const downloaded = Boolean(release && downloadedRelease === release)

  useEffect(() => {
    if (!release) return
    let active = true
    void downloads.isDownloaded(release, fileName).then(async (available) => {
      if (!available || !navigator.serviceWorker) return
      await navigator.serviceWorker.ready
      if (active) setDownloadedRelease(release)
    }).catch(() => undefined)
    return () => { active = false }
  }, [downloads, fileName, release])

  const run = async (operation: () => Promise<void>) => {
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await operation()
    } catch (cause) {
      setStatus('')
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const download = () => run(async () => {
    if (!manifest) return
    await downloads.download(manifest, ({ phase }) => {
      if (phase === 'validating') setStatus('正在校验题库…')
      if (phase === 'saving') setStatus('正在保存题库…')
    })
    setStatus('正在准备离线页面…')
    await waitForOfflinePage()
    setDownloadedRelease(manifest.release)
    setStatus('题库下载完成，可离线使用。')
  })

  const clearUnused = () => run(async () => {
    const usedReleases = Object.values(projection?.sessions ?? {}).flatMap((session) => {
      const usedRelease = session.final?.bank_release ?? session.checkpoint?.bank_release
      return usedRelease ? [usedRelease] : []
    })
    const count = await downloads.clearUnused(usedReleases)
    setStatus(`已清理 ${count} 个未使用缓存项。`)
  })

  const message = status || (downloaded ? '当前题库已下载，可离线使用。' : compact ? '' : '当前题库尚未下载。')
  const controls = (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant={compact ? 'secondary' : 'primary'} disabled={!manifest || busy} onClick={() => void download()}>
        下载当前题库
      </Button>
      {!compact && <Button variant="secondary" disabled={busy || dataLoading} onClick={() => void clearUnused()}>清理未使用缓存</Button>}
    </div>
  )
  const feedback = error
    ? <p role="alert" className="text-sm text-red-800">{error}</p>
    : <p role="status" className={message ? 'text-sm text-slate-700' : 'sr-only'}>{message}</p>

  if (compact) return <div className="grid gap-2">{controls}{feedback}</div>

  return (
    <Card title="题库离线下载">
      <div className="grid gap-4">
        <p className="break-all text-sm text-slate-600">当前版本：{release ?? '加载中'}</p>
        {feedback}
        {controls}
      </div>
    </Card>
  )
}

import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import { usePwa } from '@/app/pwa-context.ts'
import { Button } from '@/components/ui/Button.tsx'
import { LearningContext } from '@/features/learning/learning-context.ts'

const CHANNEL_NAME = 'cpa-pwa-update-v1'

type UpdateMessage =
  | { type: 'check'; requestId: string; source: string }
  | { type: 'response'; requestId: string; source: string; reason: string | null }

export function PwaUpdatePrompt() {
  const { needed, setNeeded, updateServiceWorker } = usePwa()
  const { dataLoading = false, projection, store } = useContext(LearningContext) ?? {}
  const [message, setMessage] = useState<string | null>(null)
  const tabId = useRef(globalThis.crypto.randomUUID())
  const channel = useRef<BroadcastChannel | null>(null)
  const pending = useRef(new Map<string, string[]>())

  const safetyIssue = useCallback(async (): Promise<string | null> => {
    if (dataLoading || (store && !projection)) return '学习数据尚未就绪'
    const active = Object.values(projection?.sessions ?? {}).some((session) => session.status === 'active')
    const outbox = await store?.listOutbox() ?? []
    if (active && outbox.length > 0) return `有进行中的会话和 ${outbox.length} 条待同步事件`
    if (active) return '有进行中的练习或考试'
    if (outbox.length > 0) return `有 ${outbox.length} 条待同步事件`
    return null
  }, [dataLoading, projection, store])

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const instance = new BroadcastChannel(CHANNEL_NAME)
    channel.current = instance
    instance.onmessage = (event: MessageEvent<UpdateMessage>) => {
      const data = event.data
      if (data.source === tabId.current) return
      if (data.type === 'check') {
        void safetyIssue().then((reason) => {
          const response: UpdateMessage = { type: 'response', requestId: data.requestId, source: tabId.current, reason }
          instance.postMessage(response)
        })
        return
      }
      if (data.type === 'response' && data.reason) pending.current.get(data.requestId)?.push(data.reason)
    }
    return () => {
      instance.close()
      channel.current = null
    }
  }, [safetyIssue])

  if (!needed && !message) return null

  const update = async () => {
    const localIssue = await safetyIssue()
    if (localIssue) {
      setMessage(`暂不更新：${localIssue}。请先完成并同步。`)
      return
    }
    const requestId = globalThis.crypto.randomUUID()
    if (channel.current) {
      pending.current.set(requestId, [])
      const request: UpdateMessage = { type: 'check', requestId, source: tabId.current }
      channel.current.postMessage(request)
      await new Promise((resolve) => globalThis.setTimeout(resolve, 400))
      const issues = pending.current.get(requestId) ?? []
      pending.current.delete(requestId)
      if (issues.length > 0) {
        setMessage(`其他标签页暂不能更新：${issues[0]}。请先完成并同步。`)
        return
      }
    }
    await updateServiceWorker(false)
  }

  return (
    <aside aria-label="应用更新" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-amber-950">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <p role="status">{message ?? '发现新版本。所有标签页确认安全后才会统一更新。'}</p>
        <div className="flex gap-2">
          {needed && <Button variant="secondary" onClick={() => void update()}>确认更新</Button>}
          <Button variant="ghost" onClick={() => { setNeeded(false); setMessage(null) }}>稍后处理</Button>
        </div>
      </div>
    </aside>
  )
}

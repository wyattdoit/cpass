import { useEffect, useState } from 'react'

import { Card } from '@/components/ui/Card.tsx'
import type { AiGradingUsage } from '@/data/supabase/subjective-grading-api.ts'
import { useAuth } from '@/features/auth/auth-context.ts'

function UsageCounts({ readUsage }: { readUsage: () => Promise<AiGradingUsage> }) {
  const [usage, setUsage] = useState<AiGradingUsage | 'error'>()

  useEffect(() => {
    let active = true
    void readUsage().then((result) => {
      if (active) setUsage(result)
    }).catch(() => {
      if (active) setUsage('error')
    })
    return () => { active = false }
  }, [readUsage])

  if (!usage) return <p role="status" className="text-sm text-slate-600">正在读取 AI 使用次数…</p>
  if (usage === 'error') return <p role="status" className="text-sm text-slate-600">暂时无法读取 AI 使用次数。</p>

  return (
    <dl className="grid grid-cols-2 gap-4 text-sm">
      <div>
        <dt className="text-slate-600">今日使用（北京时间）</dt>
        <dd className="mt-1 text-xl font-semibold text-violet-950 tabular-nums">{usage.todayUsed} 次</dd>
      </div>
      <div>
        <dt className="text-slate-600">累计使用</dt>
        <dd className="mt-1 text-xl font-semibold text-violet-950 tabular-nums">{usage.totalUsed} 次</dd>
      </div>
    </dl>
  )
}

export function AiUsageCard() {
  const { status, isAnonymous, getAiGradingUsage, offline, userId } = useAuth()
  if (status !== 'authenticated' || isAnonymous) return null

  return (
    <Card title="AI 使用次数">
      {getAiGradingUsage && !offline
        ? <UsageCounts key={userId} readUsage={getAiGradingUsage} />
        : <p className="text-sm text-slate-600">{offline ? '联网后可查看 AI 使用次数。' : '暂时无法读取 AI 使用次数。'}</p>}
    </Card>
  )
}

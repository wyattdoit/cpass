import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'

const desktopQuery = '(min-width: 768px)'

export function QuestionCollectionHeader({ title, description, actions }: { title: string; description: string; actions: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-3xl font-bold text-violet-950">{title}</h1>
        <p className="mt-2 text-slate-600">{description}</p>
      </div>
      <div className="flex flex-wrap items-start gap-2">{actions}</div>
    </header>
  )
}

export function QuestionFilterCard({ fieldsId, resultCount, actions, children }: { fieldsId: string; resultCount: number; actions: ReactNode; children: ReactNode }) {
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const [desktop, setDesktop] = useState(() => window.matchMedia(desktopQuery).matches)

  useEffect(() => {
    const query = window.matchMedia(desktopQuery)
    const update = () => setDesktop(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  return (
    <Card aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-3 text-lg font-bold text-violet-950">筛选与组卷</h2>
      <div className="mb-4 flex items-center justify-between gap-3 md:hidden">
        <Button variant="secondary" aria-expanded={open} aria-controls={fieldsId} onClick={() => setOpen(!open)}>
          {open ? '收起筛选' : '展开筛选'}
        </Button>
        <span className="text-sm text-slate-600">当前结果 {resultCount} 题</span>
      </div>
      <div id={fieldsId} hidden={!desktop && !open} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {children}
      </div>
      {actions}
    </Card>
  )
}

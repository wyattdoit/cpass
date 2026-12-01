import type { ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

interface EmptyProps {
  title: string
  description: string
  action?: ReactNode
  className?: string
}

export function Empty({ title, description, action, className }: EmptyProps) {
  return (
    <div className={cn('w-full max-w-md rounded-2xl border border-dashed border-violet-300 bg-white p-8 text-center', className)}>
      <div aria-hidden="true" className="mx-auto mb-5 grid size-12 place-items-center rounded-full bg-violet-100 text-xl font-bold text-violet-800">—</div>
      <h1 className="text-xl font-bold text-violet-950">{title}</h1>
      <p className="mt-3 leading-7 text-slate-600">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}

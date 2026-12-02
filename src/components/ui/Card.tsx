import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

interface CardProps extends HTMLAttributes<HTMLElement> {
  title?: string
  children: ReactNode
}

export function Card({ title, children, className, ...props }: CardProps) {
  return (
    <section className={cn('glass-panel min-w-0 rounded-2xl p-4 sm:p-6', className)} {...props}>
      {title && <h3 className="mb-3 text-lg font-bold text-violet-950">{title}</h3>}
      {children}
    </section>
  )
}

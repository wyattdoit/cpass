import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

interface CardProps extends HTMLAttributes<HTMLElement> {
  title?: string
  children: ReactNode
}

export function Card({ title, children, className, ...props }: CardProps) {
  return (
    <section className={cn('rounded-2xl border border-violet-100 bg-white p-6 shadow-sm shadow-violet-100/50', className)} {...props}>
      {title && <h3 className="mb-3 text-lg font-bold text-violet-950">{title}</h3>}
      {children}
    </section>
  )
}

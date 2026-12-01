import type { ReactNode } from 'react'

interface ErrorStateProps {
  title?: string
  description: string
  action?: ReactNode
}

export function ErrorState({ title = '出现错误', description, action }: ErrorStateProps) {
  return (
    <div role="alert" className="w-full max-w-lg rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm">
      <div aria-hidden="true" className="mx-auto mb-5 grid size-12 place-items-center rounded-full bg-red-100 text-xl font-bold text-red-800">!</div>
      <h1 className="text-xl font-bold text-red-950">{title}</h1>
      <p className="mt-3 leading-7 text-slate-700">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}

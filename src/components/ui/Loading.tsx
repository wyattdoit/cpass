interface LoadingProps {
  label?: string
}

export function Loading({ label = '正在加载' }: LoadingProps) {
  return (
    <div role="status" className="flex min-h-11 items-center justify-center gap-3 text-slate-700">
      <span aria-hidden="true" className="size-5 animate-spin rounded-full border-2 border-violet-200 border-t-violet-700 motion-reduce:animate-none" />
      <span>{label}</span>
    </div>
  )
}

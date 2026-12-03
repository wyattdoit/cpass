import { usePwa } from '@/app/pwa-context.ts'
import { Button } from '@/components/ui/Button.tsx'

export function PwaUpdatePrompt() {
  const { needed, setNeeded, updateServiceWorker } = usePwa()
  if (!needed) return null

  return (
    <aside aria-label="应用更新" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-amber-950">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <p role="status">发现新版本。强制更新会刷新已打开的学习页面，已保存的学习记录会保留。</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void updateServiceWorker(false)}>强制更新</Button>
          <Button variant="ghost" onClick={() => setNeeded(false)}>稍后处理</Button>
        </div>
      </div>
    </aside>
  )
}

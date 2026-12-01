import { Link, Route, Routes } from 'react-router-dom'
import { useAppConfig } from '@/app/config'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Empty } from '@/components/ui/Empty'

const foundations = [
  { title: '六科统一学习', description: '为会计、审计、税法等 CPA 专业阶段科目建立一致的学习入口。' },
  { title: '离线事件留痕', description: '后续版本将保留作答与自评历史，为断网学习和跨设备恢复打好基础。' },
  { title: '清晰学习反馈', description: '以今日任务、学习进度与明确状态反馈组织界面，不混淆客观判分和主观自评。' },
]

function HomePage() {
  const { isSupabaseConfigured } = useAppConfig()

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#faf9ff] text-slate-900">
      <header className="border-b border-violet-100 bg-white/90">
        <div className="mx-auto flex min-h-18 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <span className="text-lg font-bold tracking-tight text-violet-950">CPA 学习空间</span>
          <Badge variant={isSupabaseConfigured ? 'success' : 'warning'}>
            {isSupabaseConfigured ? '云端配置已就绪' : '云端同步未配置'}
          </Badge>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-16 lg:px-8">
        <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-500 px-6 py-10 text-white shadow-xl shadow-violet-200/60 sm:px-10 sm:py-14">
          <p className="mb-3 text-sm font-semibold text-violet-100">基础应用已就绪</p>
          <h1 className="max-w-3xl text-3xl font-bold leading-tight sm:text-5xl">CPA 学习空间</h1>
          <p className="mt-5 max-w-2xl text-base leading-8 text-violet-50 sm:text-lg">
            面向中国注册会计师专业阶段的现代学习工具。当前版本提供应用基础，学习、考试与同步功能将在后续任务中逐步实现。
          </p>
        </section>

        <section aria-labelledby="foundation-title" className="mt-10">
          <h2 id="foundation-title" className="text-2xl font-bold text-violet-950">为持续学习而设计</h2>
          <div className="mt-5 grid gap-5 md:grid-cols-3">
            {foundations.map((item) => (
              <Card key={item.title} title={item.title}>
                <p className="leading-7 text-slate-600">{item.description}</p>
              </Card>
            ))}
          </div>
        </section>

        {!isSupabaseConfigured && (
          <p className="mt-8 rounded-xl border border-amber-200 bg-amber-50 p-4 leading-7 text-amber-950" role="status">
            尚未设置公开 Supabase 配置，因此不会显示登录入口，也不会创建模拟会话。本地开发可复制 .env.example 并填写公开项目配置。
          </p>
        )}
      </main>
    </div>
  )
}

function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center bg-violet-50/60 p-6">
      <Empty
        title="页面不存在"
        description="你访问的地址没有对应页面，请返回首页。"
        action={<Button asChild><Link to="/">返回首页</Link></Button>}
      />
    </main>
  )
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

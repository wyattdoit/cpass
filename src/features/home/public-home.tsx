import { Badge } from '@/components/ui/Badge.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { useAppConfig } from '@/app/config.ts'
import { AuthGate } from '@/features/auth/auth-components.tsx'

const features = ['六科题库与完整练习流程', '离线事件存储与跨设备同步', '模拟考试、主观自评和学习统计']

export function PublicHome() {
  const { isSupabaseConfigured } = useAppConfig()
  return (
    <main className="mx-auto grid min-h-screen max-w-6xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1.3fr_1fr] lg:items-center">
      <section><Badge variant={isSupabaseConfigured ? 'success' : 'warning'}>{isSupabaseConfigured ? '云端配置已就绪' : '云端同步未配置'}</Badge><h1 className="mt-5 text-4xl font-bold text-violet-950 sm:text-5xl">CPA 学习空间</h1><p className="mt-5 max-w-2xl text-lg leading-8 text-slate-600">面向中国注册会计师专业阶段的学习工具。登录后可使用练习、考试、复盘、统计、计划和备份功能。</p><div className="mt-6 grid gap-3">{features.map((feature) => <p key={feature} className="rounded-xl bg-white p-4 font-semibold text-slate-700 shadow-sm">{feature}</p>)}</div></section>
      <section aria-label="账号入口">{isSupabaseConfigured ? <AuthGate><span /></AuthGate> : <Card title="需要云端配置"><p className="leading-7 text-slate-600">当前未配置 Supabase，因此不会显示登录入口或创建模拟会话。本地开发请按 README 填写公开项目配置。</p></Card>}</section>
    </main>
  )
}

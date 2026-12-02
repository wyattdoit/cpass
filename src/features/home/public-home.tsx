import { Badge } from '@/components/ui/Badge.tsx'
import { useAppConfig } from '@/app/config.ts'
import { AuthGate } from '@/features/auth/auth-components.tsx'
import { SUBJECT_LABELS } from '@/features/learning/question-utils.ts'

const subjects = Object.values(SUBJECT_LABELS)

export function PublicHome() {
  const { isSupabaseConfigured } = useAppConfig()
  return (
    <main className="mx-auto grid min-h-screen max-w-6xl content-center px-4 py-8 sm:px-6 sm:py-12">
      <div className="rounded-3xl border border-violet-100 bg-white shadow-sm shadow-violet-100/60">
        <div className="grid gap-8 p-6 sm:p-10 lg:grid-cols-[3fr_2fr] lg:items-center lg:gap-12">
          <div>
            <p className="text-sm font-semibold text-violet-800">中国注册会计师 · 专业阶段</p>
            <h1 className="mt-3 text-3xl font-bold tracking-tight text-violet-950 sm:text-5xl">CPA 学习空间</h1>
            <p className="mt-4 max-w-md text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
              按科目练习，参加模拟考试，复盘错题和主观题，查看自己的备考进度。
            </p>
          </div>

          <section aria-label="账号入口" className="rounded-2xl bg-violet-50 p-4 sm:p-6">
            <Badge variant={isSupabaseConfigured ? 'success' : 'warning'}>
              {isSupabaseConfigured ? '云端配置已就绪' : '云端同步未配置'}
            </Badge>
            <div className="mt-4">
              {isSupabaseConfigured ? (
                <AuthGate>{null}</AuthGate>
              ) : (
                <>
                  <h2 className="text-lg font-bold text-violet-950">需要云端配置</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">当前无法登录。若你在本地运行，请按 README 填写 Supabase 的公开项目配置。</p>
                </>
              )}
            </div>
          </section>
        </div>

        <section aria-labelledby="public-subjects-title" className="border-t border-violet-100 px-6 py-6 sm:px-10 sm:py-8">
          <h2 id="public-subjects-title" className="text-lg font-bold text-violet-950">专业阶段六科</h2>
          <ul role="list" className="mt-4 grid grid-cols-2 gap-x-4 sm:grid-cols-3 sm:gap-x-8">
            {subjects.map((subject) => (
              <li key={subject} className="border-t border-slate-200 py-3 text-sm font-medium text-slate-700">
                {subject}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  )
}

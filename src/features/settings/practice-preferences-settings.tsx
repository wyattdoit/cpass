import { useState } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import type { PracticePreferences } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { examCountdown, latestPlan, today } from '@/features/learning/question-utils.ts'

const questionCounts = [20, 50, 100, 200] as const

export function PracticePreferencesSettings() {
  const { manifest, projection, dataLoading, savePracticePreferences } = useLearning()
  const saved = projection?.practicePreferences ?? null
  const plan = latestPlan(projection)
  const fallback: PracticePreferences = { default_subject_id: manifest?.subjects[0]?.id ?? 'accounting', default_question_count: 20 }
  const [draft, setDraft] = useState<{ values: PracticePreferences; base: PracticePreferences | null; dirty: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const draftIsStale = draft && !draft.dirty && (draft.base?.default_subject_id !== saved?.default_subject_id || draft.base?.default_question_count !== saved?.default_question_count)
  const values = draft && !draftIsStale ? draft.values : saved ?? fallback

  if (!manifest || dataLoading) return <Loading label="正在读取练习偏好" />

  const save = async () => {
    setSaving(true)
    setMessage(null)
    try {
      await savePracticePreferences(values)
      setDraft({ values, base: saved, dirty: false })
      setMessage({ kind: 'success', text: '练习偏好已保存，将自动同步。' })
    } catch (cause) {
      setMessage({ kind: 'error', text: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card title="目标考试日">
        {plan ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xl font-semibold text-violet-950">{examCountdown(plan.exam_date, today())}</p>
              <p className="mt-1 text-sm text-slate-600">目标日期：{plan.exam_date}</p>
            </div>
            <Button asChild variant="secondary"><Link to="/plan">调整学习计划</Link></Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">尚未设置目标考试日</p>
            <Button asChild variant="secondary"><Link to="/plan">设置学习计划</Link></Button>
          </div>
        )}
      </Card>

      <Card title="默认练习设置">
        <p className="mb-4 text-sm leading-6 text-slate-600">打开随机练习时自动采用这些设置，仍可在练习前临时调整。</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-semibold">默认科目
            <select aria-label="默认科目" className="glass-input min-h-11 rounded-xl border px-3" value={values.default_subject_id} disabled={saving} onChange={(event) => setDraft({ values: { ...values, default_subject_id: event.target.value as PracticePreferences['default_subject_id'] }, base: saved, dirty: true })}>
              {manifest.subjects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-semibold">默认抽题数量
            <select aria-label="默认抽题数量" className="glass-input min-h-11 rounded-xl border px-3" value={values.default_question_count} disabled={saving} onChange={(event) => setDraft({ values: { ...values, default_question_count: Number(event.target.value) as PracticePreferences['default_question_count'] }, base: saved, dirty: true })}>
              {questionCounts.map((size) => <option key={size} value={size}>{size} 题</option>)}
            </select>
          </label>
        </div>
        <Button className="mt-4" aria-busy={saving} disabled={saving} onClick={() => void save()}>{saving ? '正在保存…' : '保存练习偏好'}</Button>
        {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={`mt-3 text-sm ${message.kind === 'error' ? 'text-red-700' : 'text-slate-700'}`}>{message.text}</p>}
      </Card>

      <Card title="常用功能">
        <nav aria-label="常用学习功能" className="flex flex-wrap gap-3">
          <Button asChild><Link to="/practice">开始练习</Link></Button>
          <Button asChild variant="secondary"><Link to="/review?type=wrong">个人错题集</Link></Button>
          <Button asChild variant="secondary"><Link to="/review?type=favorites">收藏</Link></Button>
          <Button asChild variant="secondary"><Link to="/plan">学习计划</Link></Button>
          <Button asChild variant="secondary"><Link to="/stats">学习统计</Link></Button>
        </nav>
      </Card>
    </div>
  )
}

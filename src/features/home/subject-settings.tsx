import { useId, useState } from 'react'
import type { FormEvent } from 'react'

import { Button } from '@/components/ui/Button.tsx'
import { Dialog } from '@/components/ui/Dialog.tsx'
import type { Manifest, SubjectId } from '@/domain/content.ts'
import type { Plan } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { DEFAULT_PLAN_ID, today } from '@/features/learning/question-utils.ts'

interface SubjectSettingsProps {
  manifest: Manifest
  saved: Plan | null
}

interface SubjectFormProps extends SubjectSettingsProps {
  onSaved: () => void
}

function SubjectForm({ manifest, saved, onSaved }: SubjectFormProps) {
  const { savePlan } = useLearning()
  const [selected, setSelected] = useState<SubjectId[]>(saved?.subject_ids ?? [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const toggle = (subjectId: SubjectId) => {
    setSelected((current) => current.includes(subjectId)
      ? current.filter((id) => id !== subjectId)
      : [...current, subjectId])
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const subjectIds = manifest.subjects.filter((subject) => selected.includes(subject.id)).map((subject) => subject.id)
    if (subjectIds.length === 0) {
      setError('至少选择一个目标科目')
      return
    }

    setSaving(true)
    try {
      if (saved) {
        await savePlan({ ...saved, subject_ids: subjectIds, plan_version: saved.plan_version + 1 })
      } else {
        const date = today()
        await savePlan({
          plan_id: DEFAULT_PLAN_ID,
          exam_date: date,
          subject_ids: subjectIds,
          daily_new_questions: 10,
          daily_review_questions: 5,
          plan_version: 1,
          exam_schedule: manifest.exams.map((exam) => ({ exam_id: exam.exam_id, scheduled_date: date })),
        })
      }
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <fieldset disabled={saving}>
        <legend className="font-semibold text-slate-900">目标科目</legend>
        <p className="mt-1 text-sm leading-6 text-slate-600">首页进度和今日学习任务都使用这组科目。</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {manifest.subjects.map((subject) => (
            <label key={subject.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white/70 px-3 py-2 text-sm font-semibold has-checked:border-violet-500 has-checked:bg-violet-50">
              <input
                type="checkbox"
                className="size-5 accent-violet-700"
                checked={selected.includes(subject.id)}
                onChange={() => toggle(subject.id)}
              />
              {subject.name}
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <Button type="submit" className="mt-5" aria-busy={saving} disabled={saving}>
        {saving ? '正在保存…' : saved ? '保存科目' : '保存并开始'}
      </Button>
    </form>
  )
}

export function SubjectSettings({ manifest, saved }: SubjectSettingsProps) {
  const [open, setOpen] = useState(false)
  const titleId = useId()

  if (!saved) {
    return (
      <section aria-labelledby={titleId} className="home-intro rounded-3xl border p-4 sm:p-8">
        <h1 id={titleId} className="text-3xl font-bold tracking-tight text-violet-950">选择目标科目</h1>
        <p className="mt-2 mb-5 text-slate-600">先选准备关注的科目，再查看你的个人学习进度。</p>
        <SubjectForm manifest={manifest} saved={saved} onSaved={() => undefined} />
      </section>
    )
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>管理科目</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="管理目标科目">
        <SubjectForm manifest={manifest} saved={saved} onSaved={() => setOpen(false)} />
      </Dialog>
    </>
  )
}

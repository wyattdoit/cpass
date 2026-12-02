import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Badge } from '@/components/ui/Badge.tsx'
import { Button } from '@/components/ui/Button.tsx'
import { Card } from '@/components/ui/Card.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { useLearning } from '@/features/learning/learning-context.ts'
import { useCurrentBank } from '@/features/learning/use-current-bank.ts'
import { recordForQuestion, sessionDefinitions } from '@/features/learning/question-utils.ts'

export function ExamPage() {
  const { bank, loading, error: loadError } = useCurrentBank()
  const { createSession, dataLoading } = useLearning()
  const navigate = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (loading) return <Loading label="正在加载试卷" />
  if (loadError) return <Empty title="试卷加载失败" description={loadError} />
  if (!bank) return <Empty title="暂无试卷" description="当前题库没有可用模拟考试。" />

  const start = async (examId: string) => {
    const exam = bank.exams.find((item) => item.exam_id === examId)
    if (!exam) return
    setError(null)
    setBusy(examId)
    try {
      const records = exam.question_ids.map((id) => {
        const record = recordForQuestion(bank, id)
        if (!record) throw new Error(`试卷引用题目 ${id} 不存在`)
        return record
      })
      const sessionId = await createSession({
        mode: 'exam',
        bank_release: bank.release,
        subject_id: exam.subject_id,
        exam_id: exam.exam_id,
        config_version: exam.config_version,
        remaining_ms: exam.duration_minutes * 60_000,
        questions: sessionDefinitions(records),
      })
      navigate(`/session/${sessionId}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="grid gap-6">
      <div><h1 className="text-3xl font-bold text-violet-950">模拟考试</h1><p className="mt-2 text-slate-600">考试固定试卷配置和题目版本。倒计时按墙钟恢复，后台不会暂停考试。</p></div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{error}</p>}
      {bank.exams.length === 0 ? <Empty title="暂无模拟考试" description="当前发布版本没有试卷配置。" /> : bank.exams.map((exam) => (
        <Card key={exam.exam_id} title={exam.title}>
          <div className="flex flex-wrap gap-2"><Badge variant="info">{bank.subjects.find((item) => item.id === exam.subject_id)?.name}</Badge><Badge>{exam.question_ids.length} 题</Badge><Badge>{exam.duration_minutes} 分钟</Badge><Badge>合格 {exam.pass_score} / {exam.total_score} 分</Badge></div>
          <p className="mt-4 text-sm leading-6 text-slate-600">{exam.allow_return ? '允许返回修改答案。' : '进入下一题后不能返回。'}交卷后{exam.show_analysis_after_submit ? '可查看解析' : '不展示解析'}；本示例卷不冒充官方真题。</p>
          <Button className="mt-4" aria-busy={busy === exam.exam_id} disabled={busy !== null || dataLoading} onClick={() => void start(exam.exam_id)}>{busy === exam.exam_id ? '正在创建考试…' : '开始考试'}</Button>
        </Card>
      ))}
    </div>
  )
}

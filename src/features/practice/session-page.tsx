import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { Dialog } from '@/components/ui/Dialog.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { Progress } from '@/components/ui/Progress.tsx'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import { CHECKPOINT_DEBOUNCE_MS } from '@/data/local/session-service.ts'
import { gradeAttempt } from '@/domain/grading.ts'
import type { Bank, Question, Term } from '@/domain/content.ts'
import type { AttemptAnswer } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { correctAnswerText, isAnswered, recordsForSession, sessionDefinitions } from '@/features/learning/question-utils.ts'
import { useSessionTimer } from '@/hooks/use-session-timer.ts'

import { QuestionCard } from './question-card.tsx'
import { SessionResults } from './session-results.tsx'

type Draft = AttemptAnswer | { text: '' } | null

const saveLabels = {
  initial: '尚未保存',
  restored: '已恢复上次进度',
  saving: '正在保存…',
  saved: '进度已保存',
  unanswered: '请先作答，再提交本题',
  failed: '',
}

function countdown(milliseconds: number): string {
  const seconds = Math.ceil(milliseconds / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function gradeChoice(question: Exclude<Question, { type: 'subjective' }>, answer: AttemptAnswer): boolean {
  return gradeAttempt({ question_type: question.type, max_score: question.max_score, answer }, { answer: question.answer }).correct === true
}

export function SessionPage() {
  const { sessionId = '' } = useParams()
  const { projection, events, sessions, loadRelease, refreshData, toggleFavorite, dataLoading, error: learningError } = useLearning()
  const session = projection?.sessions[sessionId]
  const checkpoint = session?.checkpoint ?? null
  const finalPayload = session?.final ?? null
  const [bank, setBank] = useState<Bank | null>(null)
  const [ready, setReady] = useState(false)
  const [position, setPosition] = useState(0)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [initialDurations, setInitialDurations] = useState<readonly number[]>([])
  const [deadline, setDeadline] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Record<string, boolean>>({})
  const [saveState, setSaveState] = useState<keyof typeof saveLabels>('initial')
  const [error, setError] = useState<string | null>(null)
  const [finalizeError, setFinalizeError] = useState<'manual' | 'timeout' | null>(null)
  const [finishing, setFinishing] = useState(false)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const initialized = useRef<string | null>(null)
  const draftsRef = useRef(drafts)
  const finalizedRef = useRef(Boolean(finalPayload))
  const saveRef = useRef<() => Promise<void>>(async () => undefined)
  const finalizeRef = useRef<(reason: 'manual' | 'timeout') => Promise<void>>(async () => undefined)
  useEffect(() => { draftsRef.current = drafts }, [drafts])
  useEffect(() => { finalizedRef.current = Boolean(finalPayload) || finishing }, [finalPayload, finishing])

  const bankRelease = checkpoint?.bank_release
  useEffect(() => {
    if (!bankRelease) return
    let active = true
    void loadRelease(bankRelease).then((loaded) => {
      if (active) setBank(loaded)
    }).catch((cause) => {
      if (!active) return
      console.error('会话题库加载失败', cause)
      setError('暂时无法加载题目，请返回题库后重试。')
    })
    return () => { active = false }
  }, [bankRelease, loadRelease])

  const records = useMemo(() => {
    if (!bank || !checkpoint) return []
    return recordsForSession(bank, checkpoint.questions)
  }, [bank, checkpoint])
  const definitions = useMemo(() => sessionDefinitions(records), [records])

  useEffect(() => {
    if (!bank || !checkpoint || !sessions || initialized.current === sessionId || records.length === 0) return
    initialized.current = sessionId
    void sessions.resumeSession(sessionId, definitions).then((recovered) => {
      const saved = recovered.checkpoint ?? checkpoint
      setDrafts(Object.fromEntries(saved.questions.map((question) => [question.question_id, question.draft])))
      if (saved.mode === 'practice') {
        const answers = new Map(saved.questions.map((question) => [question.question_id, question.draft]))
        setFeedback(Object.fromEntries(records.flatMap(({ question }) => {
          const answer = answers.get(question.id)
          return question.type === 'single_choice' && answer ? [[question.id, gradeChoice(question, answer)]] : []
        })))
      }
      setInitialDurations(saved.questions.map((question) => question.duration_ms))
      setPosition(saved.position)
      setDeadline(recovered.deadline)
      setReady(recovered.finalized === null)
      setSaveState('restored')
    }).catch((cause) => {
      console.error('恢复作答进度失败', cause)
      setError('暂时无法恢复作答进度，请重新打开这场会话。')
    })
  }, [bank, checkpoint, definitions, records, sessionId, sessions])

  const running = ready && !finalPayload && !finishing
  const timer = useSessionTimer({
    sessionKey: sessionId,
    running,
    mode: checkpoint?.mode ?? 'practice',
    deadline,
    position,
    initialDurations,
    onTimeout: () => { void finalizeRef.current('timeout') },
  })

  const currentDrafts = useCallback(() => definitions.map((definition, index) => ({
    question_id: definition.question_id,
    duration_ms: Math.round(timer.durations.current[index] ?? initialDurations[index] ?? 0),
    draft: draftsRef.current[definition.question_id] ?? null,
  })), [definitions, initialDurations, timer.durations])

  const saveCheckpoint = useCallback(async () => {
    if (!sessions || !ready || finalizedRef.current) return
    const savingDrafts = draftsRef.current
    timer.sample(false)
    setSaveState('saving')
    try {
      await sessions.saveCheckpoint({
        session_id: sessionId,
        questions: currentDrafts(),
        position,
        ...(checkpoint?.mode === 'exam' ? { remaining_ms: timer.remaining.current } : {}),
      })
      if (draftsRef.current === savingDrafts) setSaveState('saved')
    } catch (cause) {
      console.error('保存作答进度失败', cause)
      if (draftsRef.current === savingDrafts) setSaveState('failed')
    }
  }, [checkpoint, currentDrafts, position, ready, sessionId, sessions, timer])
  useEffect(() => { saveRef.current = saveCheckpoint }, [saveCheckpoint])

  const finalize = useCallback(async (reason: 'manual' | 'timeout') => {
    if (!sessions || finalizedRef.current) return
    finalizedRef.current = true
    setFinishing(true)
    setConfirmFinish(false)
    setFinalizeError(null)
    timer.sample(false)
    try {
      await sessions.finalizeSession({
        session_id: sessionId,
        questions: definitions,
        drafts: currentDrafts(),
        reason,
        ...(reason === 'timeout' && deadline ? { final_at: deadline } : {}),
      })
      await refreshData()
    } catch (cause) {
      console.error('提交会话失败', cause)
      finalizedRef.current = false
      setFinishing(false)
      setFinalizeError(reason)
    }
  }, [currentDrafts, deadline, definitions, refreshData, sessionId, sessions, timer])
  useEffect(() => { finalizeRef.current = finalize }, [finalize])

  useEffect(() => {
    if (!running) return
    const timeout = globalThis.setTimeout(() => { void saveRef.current() }, CHECKPOINT_DEBOUNCE_MS)
    return () => globalThis.clearTimeout(timeout)
  }, [drafts, position, running])

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) void saveRef.current()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      if (!finalizedRef.current) void saveRef.current()
    }
  }, [])

  const openError = error ?? (!session && !dataLoading && learningError ? '暂时无法读取学习记录，请稍后重试。' : null)
  if (openError) return <Empty title="无法打开会话" description={openError} action={<Button asChild><Link to="/bank">返回题库</Link></Button>} />
  if (!dataLoading && !session) return <Empty title="会话不存在" description="当前学习空间没有这场练习的记录。" action={<Button asChild><Link to="/bank">返回题库</Link></Button>} />
  if (finalPayload && bank) return <SessionResults bank={bank} final={finalPayload} events={events} projection={projection} />
  if (!bank || !ready || records.length === 0) return <Loading label="正在恢复题目与作答进度" />

  const index = Math.min(position, records.length - 1)
  const record = records[index]
  if (!record) return <Empty title="题目不可用" description="会话题目与题库归档不一致。" />
  const { question } = record
  const answer = drafts[question.id] ?? null
  const result = feedback[question.id]
  const isExam = checkpoint?.mode === 'exam'
  const immediateFeedback = !isExam && question.type === 'single_choice'
  const subject = bank.subjects.find((item) => item.id === question.subject_id)
  const terms: Term[] = subject?.terms.filter((term) => question.term_ids.includes(term.id)) ?? []
  const exam = checkpoint?.exam_id ? bank.exams.find((item) => item.exam_id === checkpoint.exam_id) : null
  const canReturn = checkpoint?.mode === 'practice' || exam?.allow_return !== false
  const answeredCount = records.filter((item) => isAnswered(drafts[item.question.id])).length

  const changeAnswer = (next: Draft) => {
    setSaveState('saving')
    setDrafts((previous) => ({ ...previous, [question.id]: next }))
    if (immediateFeedback && question.type === 'single_choice' && next) {
      setFeedback((previous) => ({ ...previous, [question.id]: gradeChoice(question, next) }))
    }
  }

  const submitCurrent = async () => {
    if (!isAnswered(answer)) {
      setSaveState('unanswered')
      return
    }
    if (!isExam && question.type === 'multiple_choice' && answer) {
      setFeedback((previous) => ({ ...previous, [question.id]: gradeChoice(question, answer) }))
    }
    await saveCheckpoint()
  }

  const finishLabel = isExam ? '交卷' : '完成练习'
  const finish = () => {
    if (finalizeError === 'timeout') {
      void finalize('timeout')
      return
    }
    setConfirmFinish(true)
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-violet-950">{checkpoint?.mode === 'exam' ? '模拟考试' : '练习'} · 第 {index + 1} / {records.length} 题</h1>
          <p role="status" className="mt-1 text-sm text-slate-600">{saveLabels[saveState]}</p>
        </div>
        {checkpoint?.mode === 'exam' && <p role="timer" className="rounded-xl bg-violet-100 px-4 py-2 font-mono text-xl font-bold text-violet-950">剩余 {countdown(timer.remainingMs)}</p>}
      </div>
      {!finishing && (finalizeError || saveState === 'failed') && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p role="alert" className="leading-6">
            <strong>{finalizeError ? (isExam ? '交卷失败' : '练习暂未完成') : '进度保存失败'}。</strong>
            {' 当前答案仍在此页，可以重试。'}
          </p>
          <Button variant="secondary" onClick={() => {
            if (finalizeError) void finalize(finalizeError)
            else void saveCheckpoint()
          }}>
            {finalizeError ? `重试${finishLabel}` : '重新保存'}
          </Button>
        </div>
      )}
      <Progress value={answeredCount} max={records.length} label={`已作答 ${answeredCount} / ${records.length}`} />
      <QuestionCard
        record={record}
        answer={answer}
        onChange={changeAnswer}
        disabled={Boolean(result !== undefined && !immediateFeedback)}
        favorite={projection?.favorites[question.id] ?? false}
        onToggleFavorite={() => { void toggleFavorite(record) }}
        terms={terms}
        feedback={result}
      />
      {result !== undefined && (
        <details key={answer && 'selected_option' in answer ? `${question.id}/${answer.selected_option}` : question.id} open className="glass-panel rounded-2xl p-4 sm:p-6">
          <summary className="cursor-pointer text-lg font-bold text-violet-950">答案与解析</summary>
          <div className="mt-4">
            <p className="mb-2 font-semibold">参考答案：</p>
            <MarkdownContent>{correctAnswerText(question)}</MarkdownContent>
            {question.type !== 'subjective' && <MarkdownContent className="mt-3">{question.analysis}</MarkdownContent>}
          </div>
        </details>
      )}
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" disabled={!canReturn || index === 0} onClick={() => setPosition(index - 1)}>上一题</Button>
        <Button variant="secondary" disabled={index === records.length - 1} onClick={() => setPosition(index + 1)}>下一题</Button>
        {!immediateFeedback && (
          <Button variant="secondary" disabled={result !== undefined} onClick={() => void submitCurrent()}>
            {question.type === 'subjective' ? '保存草稿' : isExam ? '保存答案' : '提交本题'}
          </Button>
        )}
        <Button variant={isExam ? 'danger' : 'primary'} disabled={finishing} onClick={finish}>{finishing ? '正在提交…' : finishLabel}</Button>
      </div>
      <Dialog open={confirmFinish} onClose={() => setConfirmFinish(false)} title={finishLabel}>
        <p className="text-sm leading-6">提交后将显示结果，答案无法再修改。</p>
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirmFinish(false)}>继续作答</Button>
          <Button variant={isExam ? 'danger' : 'primary'} onClick={() => void finalize('manual')}>确认提交</Button>
        </div>
      </Dialog>
      {canReturn && (
        <nav aria-label="答题卡" className="flex flex-wrap gap-2">
          {records.map((item, itemIndex) => {
            const result = feedback[item.question.id]
            const answered = isAnswered(drafts[item.question.id])
            const status = result === true ? '回答正确' : result === false ? '回答错误' : answered ? '已作答' : '未作答'
            const color = result === true
              ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
              : result === false
                ? 'border-red-500 bg-red-50 text-red-900'
                : answered ? 'border-slate-400 bg-slate-100 text-slate-800' : 'border-slate-300 bg-white'
            return (
              <button
                key={item.question.id}
                type="button"
                aria-label={`转到第 ${itemIndex + 1} 题，${status}`}
                aria-current={itemIndex === index ? 'step' : undefined}
                onClick={() => setPosition(itemIndex)}
                className={`min-h-11 min-w-11 rounded-lg border px-2 ${color} ${itemIndex === index ? 'ring-2 ring-violet-700 ring-offset-2' : ''}`}
              >
                {itemIndex + 1}
              </button>
            )
          })}
        </nav>
      )}
    </div>
  )
}

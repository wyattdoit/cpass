import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { Button } from '@/components/ui/Button.tsx'
import { cn } from '@/components/ui/cn.ts'
import { Dialog } from '@/components/ui/Dialog.tsx'
import { Empty } from '@/components/ui/Empty.tsx'
import { Loading } from '@/components/ui/Loading.tsx'
import { MarkdownContent } from '@/components/markdown/markdown-content.tsx'
import { CHECKPOINT_DEBOUNCE_MS } from '@/data/local/session-service.ts'
import { sessionOrder } from '@/domain/session-order.ts'
import { gradeAttempt } from '@/domain/grading.ts'
import type { Bank, Question } from '@/domain/content.ts'
import type { AttemptAnswer } from '@/domain/events.ts'
import { useLearning } from '@/features/learning/learning-context.ts'
import { correctAnswerLetters, formatPercent, isAnswered, isMultipleChoiceComplete, QUESTION_TYPE_LABELS, recordsForSession, sessionDefinitions, toggleMultipleChoice } from '@/features/learning/question-utils.ts'
import { useSessionTimer } from '@/hooks/use-session-timer.ts'

import { DraftAiFeedback } from './draft-ai-feedback.tsx'
import type { DraftAiGrade } from './draft-ai-feedback.tsx'
import { CountdownDisplay, PracticeCountdown } from './practice-countdown.tsx'
import { chapterProgress, practicedQuestionIds } from './practice-progress.ts'
import { QuestionCard } from './question-card.tsx'
import { SessionResults } from './session-results.tsx'

type Draft = AttemptAnswer | { text: '' } | null

const saveLabels = {
  initial: '尚未保存',
  restored: '已恢复上次进度',
  saving: '正在保存…',
  saved: '进度已保存',
  unanswered: '请先作答，再提交本题',
  incompleteMultiple: '多选题至少选择 2 项，请再选择 1 项后提交',
  failed: '',
}

function gradeChoice(question: Exclude<Question, { type: 'subjective' }>, answer: AttemptAnswer): boolean {
  return gradeAttempt({ question_type: question.type, max_score: question.max_score, answer }, { answer: question.answer }).correct === true
}

function answerSheetGroups(order: ReturnType<typeof sessionOrder>) {
  const groups: { type: Question['type']; start: number; positions: number[] }[] = []
  order.forEach(({ type, position }, index) => {
    const previous = groups.at(-1)
    if (previous?.type === type) previous.positions.push(position)
    else groups.push({ type, start: index, positions: [position] })
  })
  return groups
}

function SessionShortcuts({ onKeyDown }: { onKeyDown(event: KeyboardEvent): void }) {
  const handleKeyDown = useEffectEvent(onKeyDown)
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
  return null
}

export function SessionPage() {
  const { sessionId = '' } = useParams()
  return <ActiveSession key={sessionId} sessionId={sessionId} />
}

function ActiveSession({ sessionId }: { sessionId: string }) {
  const { projection, events, sessions, manifest, loadRelease, refreshData, toggleFavorite, requestAiGrade, dataLoading, error: learningError } = useLearning()
  const session = projection?.sessions[sessionId]
  const checkpoint = session?.checkpoint ?? null
  const finalPayload = session?.final ?? null
  const [bank, setBank] = useState<Bank | null>(null)
  const [ready, setReady] = useState(false)
  const [position, setPosition] = useState(0)
  const [answerSheetOpen, setAnswerSheetOpen] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [draftGrades, setDraftGrades] = useState<Record<string, DraftAiGrade>>({})
  const [pendingChoices, setPendingChoices] = useState<Record<string, string | null>>({})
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
  const answerSheetRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const saveRef = useRef<() => Promise<void>>(async () => undefined)
  const finalizeRef = useRef<(reason: 'manual' | 'timeout') => Promise<void>>(async () => undefined)
  useEffect(() => { draftsRef.current = drafts }, [drafts])
  useEffect(() => { finalizedRef.current = Boolean(finalPayload) || finishing }, [finalPayload, finishing])

  const bankRelease = finalPayload?.bank_release ?? checkpoint?.bank_release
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
  const order = useMemo(() => sessionOrder(checkpoint?.mode ?? 'practice', records.map(({ question }) => question.type)), [checkpoint?.mode, records])
  const sheetGroups = useMemo(() => answerSheetGroups(order), [order])
  const chapterTotals = useMemo(() => {
    const practiced = practicedQuestionIds(projection)
    const archivedTotals = chapterProgress(bank?.questions.map(({ question }) => question) ?? [], practiced)
    if (manifest && manifest.release !== bank?.release) {
      for (const [id, total] of chapterProgress(manifest.questions, practiced)) archivedTotals.set(id, total)
    }
    return archivedTotals
  }, [bank, manifest, projection])

  useEffect(() => {
    if (!bank || !checkpoint || !sessions || initialized.current === sessionId || records.length === 0) return
    initialized.current = sessionId
    void sessions.resumeSession(sessionId, definitions).then((recovered) => {
      const saved = recovered.checkpoint ?? checkpoint
      setDrafts(Object.fromEntries(saved.questions.map((question) => [question.question_id, question.draft])))
      setPendingChoices({})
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

  const currentDrafts = useCallback((pending: typeof pendingChoices = {}) => definitions.map((definition, index) => {
    const choice = pending[definition.question_id]
    return {
      question_id: definition.question_id,
      duration_ms: Math.round(timer.durations.current[index] ?? initialDurations[index] ?? 0),
      draft: choice ? { selected_option: choice } : draftsRef.current[definition.question_id] ?? null,
    }
  }), [definitions, initialDurations, timer.durations])

  const validateMultipleChoices = useCallback(() => {
    const incompleteIndex = definitions.findIndex((definition) => {
      if (definition.question_type !== 'multiple_choice') return false
      const draft = draftsRef.current[definition.question_id]
      return isAnswered(draft) && !isMultipleChoiceComplete(draft)
    })
    if (incompleteIndex === -1) return true
    setPosition(incompleteIndex)
    setSaveState('incompleteMultiple')
    setConfirmFinish(false)
    headingRef.current?.focus({ preventScroll: true })
    return false
  }, [definitions])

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
    if (reason === 'manual' && !validateMultipleChoices()) return
    finalizedRef.current = true
    setFinishing(true)
    setConfirmFinish(false)
    setFinalizeError(null)
    timer.sample(false)
    try {
      await sessions.finalizeSession({
        session_id: sessionId,
        questions: definitions,
        drafts: currentDrafts(pendingChoices),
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
  }, [currentDrafts, deadline, definitions, pendingChoices, refreshData, sessionId, sessions, timer, validateMultipleChoices])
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

  useEffect(() => {
    const sheet = answerSheetRef.current
    const current = sheet?.querySelector<HTMLElement>('[aria-current="step"]')
    if (!sheet?.clientHeight || !current) return
    const title = current.closest('section')?.querySelector('h3')
    const top = current.offsetTop - (title?.offsetHeight ?? 0) - 8
    const bottom = current.offsetTop + current.offsetHeight + 4
    if (top < sheet.scrollTop) sheet.scrollTop = top
    else if (bottom > sheet.scrollTop + sheet.clientHeight) sheet.scrollTop = bottom - sheet.clientHeight
  }, [position, ready, answerSheetOpen])

  const openError = error ?? (!session && !dataLoading && learningError ? '暂时无法读取学习记录，请稍后重试。' : null)
  if (openError) return <Empty title="无法打开会话" description={openError} action={<Button asChild><Link to="/bank">返回题库</Link></Button>} />
  if (!dataLoading && !session) return <Empty title="会话不存在" description="当前学习空间没有这场练习的记录。" action={<Button asChild><Link to="/bank">返回题库</Link></Button>} />
  if (finalPayload && bank) return <SessionResults bank={bank} final={finalPayload} events={events} projection={projection} draftGrades={draftGrades} />
  if (!bank || !ready || records.length === 0) return <Loading label="正在恢复题目与作答进度" />

  const index = order.findIndex((item) => item.position === position)
  const record = records[position]
  if (!record) return <Empty title="题目不可用" description="会话题目与题库归档不一致。" />
  const { question } = record
  const chapter = bank.chapters.find((item) => item.id === question.chapter_id)
  const chapterTotal = chapterTotals.get(question.chapter_id)
  const result = feedback[question.id]
  const isExam = checkpoint?.mode === 'exam'
  const immediateFeedback = !isExam && question.type === 'single_choice'
  const pendingChoice = pendingChoices[question.id]
  const answer = pendingChoice ? { selected_option: pendingChoice } : drafts[question.id] ?? null
  const draftText = answer && 'text' in answer ? answer.text.trim() : ''
  const draftGrade = draftGrades[question.id]
  const exam = checkpoint?.exam_id ? bank.exams.find((item) => item.exam_id === checkpoint.exam_id) : null
  const canReturn = checkpoint?.mode === 'practice' || exam?.allow_return !== false
  const answeredCount = records.filter((item) => isAnswered(drafts[item.question.id])).length
  const canGoBack = canReturn && index > 0
  const canGoForward = index < records.length - 1

  const goToQuestion = (next: number) => {
    const target = order[next]
    if (finishing || !target || next === index) return
    setPosition(target.position)
    headingRef.current?.focus({ preventScroll: true })
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const selectQuestion = (next: number) => {
    if (finishing) return
    setAnswerSheetOpen(false)
    if (next === index) {
      headingRef.current?.focus()
      return
    }
    goToQuestion(next)
  }

  const changeAnswer = (next: Draft) => {
    setSaveState('saving')
    setDrafts((previous) => ({ ...previous, [question.id]: next }))
    if (immediateFeedback && question.type === 'single_choice' && next) {
      setPendingChoices((previous) => ({ ...previous, [question.id]: null }))
      setFeedback((previous) => ({ ...previous, [question.id]: gradeChoice(question, next) }))
    }
  }

  const gradeDraft = async () => {
    if (isExam || !requestAiGrade || question.type !== 'subjective' || !draftText || finishing || draftGrade?.status === 'grading') return
    setDraftGrades((previous) => ({ ...previous, [question.id]: { status: 'grading', answer: draftText } }))
    try {
      const results = await requestAiGrade(question, draftText)
      setDraftGrades((previous) => ({ ...previous, [question.id]: { status: 'ready', answer: draftText, results } }))
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '暂时无法完成 AI 批改。'
      setDraftGrades((previous) => ({ ...previous, [question.id]: { status: 'error', answer: draftText, message } }))
    }
  }

  const submitCurrent = async () => {
    if (finishing || result !== undefined) return
    if (!isAnswered(answer)) {
      setSaveState('unanswered')
      return
    }
    if (question.type === 'multiple_choice' && !isMultipleChoiceComplete(answer)) {
      setSaveState('incompleteMultiple')
      return
    }
    if (immediateFeedback) {
      changeAnswer(answer)
      return
    }
    if (!isExam && question.type === 'multiple_choice' && answer) {
      setFeedback((previous) => ({ ...previous, [question.id]: gradeChoice(question, answer) }))
    }
    await saveCheckpoint()
  }

  const handleShortcut = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (confirmFinish || finishing) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('header, footer, textarea, select, input:not([type="radio"], [type="checkbox"]), [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"]')) return

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      if (event.key === 'ArrowLeft' && canGoBack) goToQuestion(index - 1)
      if (event.key === 'ArrowRight' && canGoForward) goToQuestion(index + 1)
      return
    }

    if (question.type === 'subjective' || result !== undefined) return
    if (event.key === 'Enter' && (pendingChoice || !immediateFeedback) && !target?.closest('button, a[href], summary, [role="button"]')) {
      event.preventDefault()
      void submitCurrent()
      return
    }

    if (!/^[1-4]$/.test(event.key)) return
    const option = question.options[Number(event.key) - 1]
    if (!option) return
    event.preventDefault()
    if (immediateFeedback) {
      setPendingChoices((previous) => ({
        ...previous,
        [question.id]: previous[question.id] === option.id ? null : option.id,
      }))
    } else if (question.type === 'single_choice') {
      changeAnswer(answer && 'selected_option' in answer && answer.selected_option === option.id ? null : { selected_option: option.id })
    } else {
      changeAnswer(toggleMultipleChoice(answer, option.id))
    }
  }

  const finishLabel = isExam ? '交卷' : '完成练习'
  const finish = () => {
    if (finalizeError === 'timeout') {
      void finalize('timeout')
      return
    }
    if (!validateMultipleChoices()) return
    setConfirmFinish(true)
  }

  const questionActions = (
    <>
      <Button variant="secondary" className="px-3" aria-keyshortcuts="ArrowLeft" disabled={finishing || !canGoBack} onClick={() => goToQuestion(index - 1)}>上一题</Button>
      {result === undefined && (!immediateFeedback || pendingChoice) && (
        <Button variant="secondary" className="px-3" aria-keyshortcuts={question.type === 'subjective' ? undefined : 'Enter'} disabled={finishing} onClick={() => void submitCurrent()}>
          {question.type === 'subjective' ? '保存草稿' : isExam ? '保存答案' : '提交本题'}
        </Button>
      )}
      <Button variant={isExam ? 'secondary' : 'primary'} className="px-3" aria-keyshortcuts="ArrowRight" disabled={finishing || !canGoForward} onClick={() => goToQuestion(index + 1)}>下一题</Button>
    </>
  )

  return (
    <div className="-mt-4 grid gap-2 sm:-mt-2 sm:gap-3">
      <SessionShortcuts onKeyDown={handleShortcut} />
      <div className={cn('grid min-w-0 items-start gap-2 sm:gap-3', canReturn && 'lg:grid-cols-[12rem_minmax(0,1fr)]')}>
        {((chapter && chapterTotal) || canReturn) && (
          <aside className={cn('glass-panel grid min-w-0 gap-2 rounded-2xl p-2 sm:p-3', canReturn && 'lg:sticky lg:top-[4.75rem]')}>
            <div className="flex min-w-0 items-center gap-2">
              {chapter && chapterTotal && (
                <section aria-label="章节进度" className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold wrap-anywhere text-violet-950">{chapter.title}</h2>
                  <p className="text-sm tabular-nums text-slate-700">
                    已完成 {chapterTotal.completed} / {chapterTotal.total} 题 · {formatPercent(chapterTotal.completed / chapterTotal.total)}
                  </p>
                  <progress aria-label={chapter.title + '完成进度'} className="mt-1 hidden h-1.5 w-full accent-violet-700 lg:block" value={chapterTotal.completed} max={chapterTotal.total} />
                </section>
              )}
              {canReturn && (
                <Button variant="secondary" className="shrink-0 px-3 lg:hidden" aria-expanded={answerSheetOpen} aria-controls="session-answer-sheet" onClick={() => setAnswerSheetOpen(!answerSheetOpen)}>
                  答题卡
                </Button>
              )}
            </div>
            {canReturn && (
              <nav
                id="session-answer-sheet"
                ref={answerSheetRef}
                aria-label="答题卡"
                className={cn(
                  'relative max-h-48 scroll-pt-7 content-start gap-3 overflow-y-auto overscroll-contain p-1 lg:grid lg:max-h-[calc(100dvh-11rem)]',
                  answerSheetOpen ? 'grid' : 'hidden',
                )}
              >
                {sheetGroups.map(({ type, start, positions }) => (
                  <section key={start} role="group" aria-labelledby={`answer-sheet-${start}`} className="grid gap-1">
                    <h3 id={`answer-sheet-${start}`} className="sticky top-0 z-10 rounded bg-violet-50 px-1 text-sm font-semibold text-slate-800">
                      {QUESTION_TYPE_LABELS[type]}
                    </h3>
                    <div className="flex flex-wrap gap-1">
                      {positions.map((savedPosition, offset) => {
                        const id = records[savedPosition]!.question.id
                        const itemIndex = start + offset
                        const result = feedback[id]
                        const isCurrent = itemIndex === index
                        const hasPendingChoice = Boolean(pendingChoices[id])
                        const hasAnswer = hasPendingChoice || isAnswered(drafts[id])
                        const answerStatus = hasPendingChoice ? '已暂选' : hasAnswer ? '已作答' : '未作答'
                        const status = result === true ? '回答正确' : result === false ? '回答错误' : answerStatus
                        const color = result === true
                          ? 'border-emerald-500 bg-emerald-200 text-emerald-950 aria-[current=step]:bg-emerald-800'
                          : result === false
                            ? 'border-red-500 bg-red-200 text-red-950 aria-[current=step]:bg-red-800'
                            : cn(
                              'aria-[current=step]:bg-violet-700',
                              hasAnswer ? 'border-violet-400 bg-violet-200 text-violet-950' : 'border-slate-300 bg-slate-100 text-slate-800',
                            )
                        return (
                          <button
                            key={id}
                            type="button"
                            title={QUESTION_TYPE_LABELS[type]}
                            aria-label={`转到第 ${itemIndex + 1} 题，${status}`}
                            aria-current={isCurrent ? 'step' : undefined}
                            onClick={() => selectQuestion(itemIndex)}
                            className={cn(
                              'relative size-11 rounded-lg border text-sm tabular-nums hover:border-violet-400 focus-visible:outline-offset-1 aria-[current=step]:font-bold aria-[current=step]:text-white',
                              color,
                            )}
                          >
                            {itemIndex + 1}
                            {result !== undefined && (
                              <span aria-hidden="true" className="absolute top-1 right-1 text-[10px] leading-none font-bold">
                                {result ? '✓' : '×'}
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </section>
                ))}
              </nav>
            )}
          </aside>
        )}
        <div className="session-reading flex min-w-0 flex-col gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div>
              <h1 ref={headingRef} tabIndex={-1} className="session-heading text-lg font-bold text-violet-950 sm:text-xl">{isExam ? '模拟考试' : '练习'} · 第 {index + 1} / {records.length} 题</h1>
              <p role="status" className="text-xs text-slate-600 sm:text-sm">{pendingChoice ? '已暂选，提交后保存' : saveLabels[saveState]}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isExam ? <CountdownDisplay label="整卷剩余" milliseconds={timer.remainingMs} /> : (
                <PracticeCountdown key={question.id} sessionId={sessionId} question={question} running={running && result === undefined} initialElapsedMs={initialDurations[position] ?? 0} />
              )}
              <Button variant={isExam ? 'danger' : 'secondary'} className="px-3" disabled={finishing} onClick={finish}>{finishing ? '正在提交…' : finishLabel}</Button>
            </div>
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
          <div key={question.id} className="grid min-w-0 gap-2">
            <QuestionCard
              record={record}
              answer={answer}
              onChange={changeAnswer}
              disabled={finishing || result !== undefined}
              revealAnswer={!isExam && result !== undefined}
              favorite={projection?.favorites[question.id] ?? false}
              onToggleFavorite={() => { void toggleFavorite(record) }}
              shortcuts
              answerActions={!isExam && question.type === 'subjective' && (requestAiGrade || draftGrade) && (
                <DraftAiFeedback question={question} answer={draftText} grade={draftGrade} available={Boolean(requestAiGrade)} disabled={finishing} onGrade={() => void gradeDraft()} />
              )}
            />
            {!isExam && result !== undefined && question.type !== 'subjective' && (
              <details open className="glass-panel min-w-0 rounded-2xl px-3 py-2 sm:px-4 sm:py-3">
                <summary className="cursor-pointer font-bold text-violet-950">
                  答案与解析
                  <span role="status" className={cn('ml-2 inline-block rounded-lg px-2 py-1 text-xs', result ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-900')}>
                    {result ? '回答正确' : '回答错误'}
                  </span>
                </summary>
                <p className="mt-1 font-semibold text-violet-950">正确答案 {correctAnswerLetters(question)}</p>
                <MarkdownContent className="mt-1 text-sm leading-6">{question.analysis}</MarkdownContent>
              </details>
            )}
          </div>
          <div role="group" aria-label="作答操作" className="session-action-bar glass-panel sticky bottom-0 z-10 mt-auto flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-xl px-2 pt-1.5 sm:px-3">
            <div className="min-w-0">
              <p className="text-sm font-medium tabular-nums text-slate-700">已作答 {answeredCount} / {records.length}</p>
              <p className="hidden text-xs text-slate-600 sm:block">
                {question.type !== 'subjective' && `1–4 选项 · Enter ${isExam ? '保存' : '提交'} · `}{canReturn ? '← / → 切题' : '→ 下一题'}
              </p>
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1 sm:gap-2">{questionActions}</div>
          </div>
        </div>
      </div>
      <Dialog open={confirmFinish} onClose={() => setConfirmFinish(false)} title={finishLabel}>
        <p className="text-sm leading-6">提交后将显示结果，答案无法再修改。</p>
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirmFinish(false)}>继续作答</Button>
          <Button variant={isExam ? 'danger' : 'primary'} onClick={() => void finalize('manual')}>确认提交</Button>
        </div>
      </Dialog>
    </div>
  )
}

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { CaseDetailPage, CaseListPage } from '@/features/cases/case-pages.tsx'
import { REVENUE_CHAPTER_ID, studyCases } from '@/features/cases/case-content.ts'
import type { CaseStep } from '@/features/cases/case-content.ts'
import { LearningContext } from '@/features/learning/learning-context.ts'
import { openStore } from '../local/helpers.ts'
import { createLearningValue } from './page-test-utils.ts'

const studyCase = studyCases[0]!
const [guided, transfer, revisit] = studyCase.exercises
const casePath = `/cases/${studyCase.slug}`

async function renderCases(store: Awaited<ReturnType<typeof openStore>>, path = casePath) {
  const events = await store.getAllEvents()
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LearningContext.Provider value={createLearningValue({ store, events })}>
        <Routes>
          <Route path="/cases" element={<CaseListPage />} />
          <Route path="/cases/:caseId" element={<CaseDetailPage />} />
        </Routes>
      </LearningContext.Provider>
    </MemoryRouter>,
  )
}

async function answer(user: ReturnType<typeof userEvent.setup>, step: CaseStep, role: 'checkbox' | 'radio', ids = step.correct) {
  const group = screen.getByRole('group', { name: step.prompt })
  for (const id of ids) {
    await user.click(within(group).getByRole(role, { name: step.options.find((option) => option.id === id)!.text }))
  }
  await user.click(screen.getByRole('button', { name: '提交本步' }))
}

describe('实务案例', () => {
  it('刷新后续答，换题到两步都提交后才显示诊断，并单独记录回访', async () => {
    const user = userEvent.setup()
    const store = await openStore({ databaseName: crypto.randomUUID(), localOnly: true })
    try {
      await renderCases(store)
      expect(screen.queryByText(guided.modelAnswer[0])).not.toBeInTheDocument()
      await answer(user, guided.steps[0], 'checkbox')
      expect(await screen.findByRole('group', { name: guided.steps[1].prompt })).toBeVisible()
      cleanup()

      await renderCases(store)
      expect(screen.getByRole('group', { name: guided.steps[1].prompt })).toBeVisible()
      await answer(user, guided.steps[1], 'radio')
      expect(await screen.findByRole('heading', { name: '考场答题范文' })).toBeVisible()

      await user.click(screen.getByRole('link', { name: '开始换情境练习' }))
      const wrong = transfer.steps[0].options.find((option) => !transfer.steps[0].correct.includes(option.id))!
      await answer(user, transfer.steps[0], 'checkbox', [wrong.id])
      expect(await screen.findByRole('group', { name: transfer.steps[1].prompt })).toBeVisible()
      expect(screen.queryByText(wrong.explanation)).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: '考场答题范文' })).not.toBeInTheDocument()
      await answer(user, transfer.steps[1], 'radio')
      expect(await screen.findByText('找关键事实需复习')).toBeVisible()
      expect(screen.getByText('判断正确')).toBeVisible()
      expect(screen.getByRole('link', { name: '练本章题目' })).toHaveAttribute('href', `/bank?subject=accounting&chapter=${REVENUE_CHAPTER_ID}`)

      await user.click(screen.getByRole('link', { name: '再测一道' }))
      await answer(user, revisit.steps[0], 'checkbox')
      expect(await screen.findByRole('group', { name: revisit.steps[1].prompt })).toBeVisible()
      await answer(user, revisit.steps[1], 'radio')
      expect(await screen.findByText('两步均答对')).toBeVisible()
      expect((await store.getAllEvents()).map((event) => event.payload)).toEqual(expect.arrayContaining([
        expect.objectContaining({ exercise: 'transfer', answers: [[wrong.id], transfer.steps[1].correct] }),
        expect.objectContaining({ exercise: 'revisit', answers: revisit.steps.map((step) => step.correct) }),
      ]))
    } finally {
      cleanup()
      await store.close()
    }
  })

  it('保存失败时保留用户已选的事实并允许重试', async () => {
    const user = userEvent.setup()
    let fail = true
    const store = await openStore({
      databaseName: crypto.randomUUID(), localOnly: true,
      faults: { beforeCommit: () => { if (fail) throw new Error('write failed') } },
    })
    try {
      await renderCases(store)
      await answer(user, guided.steps[0], 'checkbox')
      expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
      expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(guided.steps[0].correct.length)
      fail = false
      await user.click(screen.getByRole('button', { name: '提交本步' }))
      expect(await screen.findByRole('group', { name: guided.steps[1].prompt })).toBeVisible()
    } finally {
      cleanup()
      await store.close()
    }
  })
})

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

import { REVENUE_CHAPTER_ID, studyCases } from '../src/features/cases/case-content.ts'

const studyCase = studyCases[0]!
const [guided, transfer] = studyCase.exercises

test('访客从章节练习进入案例，可离线续答并转到对应题库章节', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/#/practice')
  await page.getByRole('link', { name: '实务案例' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '实务案例' })).toBeVisible()
  await page.getByRole('link', { name: '开始' + studyCase.title }).click()
  await expect(page.getByRole('heading', { name: guided.title })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const a11y = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(a11y.violations).toEqual([])

  for (const option of guided.steps[0].options.filter(({ id }) => guided.steps[0].correct.includes(id))) {
    await page.getByRole('checkbox', { name: option.text, exact: true }).check()
  }
  await page.getByRole('button', { name: '提交本步' }).click()
  await expect(page.getByRole('group', { name: guided.steps[1].prompt })).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)

  await context.setOffline(true)
  await page.reload()
  const correctJudgment = guided.steps[1].options.find(({ id }) => guided.steps[1].correct.includes(id))!
  await page.getByRole('radio', { name: correctJudgment.text, exact: true }).check()
  await page.getByRole('button', { name: '提交本步' }).click()
  await expect(page.getByRole('heading', { name: '考场答题范文' })).toBeVisible()

  await page.getByRole('link', { name: '开始换情境练习' }).click()
  await expect(page.getByRole('heading', { name: transfer.title })).toBeVisible()
  await expect(page.getByRole('heading', { name: '考场答题范文' })).toHaveCount(0)
  await page.getByRole('link', { name: '返回实务案例' }).click()
  await page.getByRole('heading', { name: studyCase.title }).locator('..').getByText('作答记录').click()
  await page.getByRole('link', { name: /^引导案例 · 两步均答对/ }).click()

  await context.setOffline(false)
  await page.getByRole('link', { name: '练本章题目' }).click()
  await page.getByRole('button', { name: '展开筛选' }).click()
  await expect(page.getByRole('combobox', { name: '科目' })).toHaveValue('accounting')
  await expect(page.getByRole('combobox', { name: '章节' })).toHaveValue(REVENUE_CHAPTER_ID)
})

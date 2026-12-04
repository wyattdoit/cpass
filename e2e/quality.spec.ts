import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const viewports = [
  { width: 360, height: 800 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
]

for (const viewport of viewports) {
  test(`${viewport.width}px 下公开页面无横向溢出`, async ({ page }) => {
    await page.setViewportSize(viewport)
    for (const route of ['/#/', '/#/bank', '/#/practice', '/#/exam', '/#/notices']) {
      await page.goto(route)
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
  })
}

test('手机题库可展开筛选、重置条件并管理选择', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/#/bank')

  const fields = page.locator('#bank-filter-fields')
  await expect(fields).toBeHidden()
  await expect(page.getByRole('button', { name: '清空选择' })).toBeDisabled()
  await page.getByRole('button', { name: '展开筛选' }).click()
  await expect(fields).toBeVisible()

  await page.getByLabel('难度').selectOption('3')
  await page.getByLabel('关键词或中英文术语').fill('不存在的题目关键词')
  await expect(page.getByRole('heading', { name: '没有匹配题目' })).toBeVisible()
  await expect(page.getByRole('button', { name: '开始 0 题练习' })).toBeDisabled()
  await page.getByRole('button', { name: '重置筛选' }).click()
  await expect(page.getByLabel('难度')).toHaveValue('all')
  await expect(page.getByLabel('关键词或中英文术语')).toHaveValue('')
  await expect(page.getByRole('button', { name: '开始 10 题练习' })).toBeEnabled()

  await page.getByRole('checkbox', { name: /选择题目：关于会计工作责任/ }).check()
  await expect(page.getByRole('button', { name: '练习已选 1 题' })).toBeVisible()
  await page.getByRole('button', { name: '清空选择' }).click()
  await expect(page.getByRole('button', { name: '清空选择' })).toBeDisabled()
})

test('公开页面、答题确认框和逐题结果通过 WCAG AA 自动检查', async ({ page }) => {
  for (const route of ['/#/', '/#/bank', '/#/practice', '/#/exam', '/#/notices']) {
    await page.goto(route)
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
    expect(results.violations).toEqual([])
  }

  await page.goto('/#/bank')
  await page.getByRole('button', { name: '开始 10 题练习' }).click()
  const sessionResults = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(sessionResults.violations).toEqual([])
  await page.getByRole('button', { name: '完成练习' }).click()
  const dialogResults = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(dialogResults.violations).toEqual([])
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()
  await expect(page.getByRole('region', { name: '成绩总览' })).toContainText('未作答 10')
  const results = page.getByRole('region', { name: '逐题结果' })
  await expect(results.getByRole('listitem')).toHaveCount(10)
  await expect(results.locator('details[open]')).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 800 })
  await results.locator('summary').nth(1).click()
  await expect(results.getByRole('heading', { name: '答案与解析' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const completedResults = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(completedResults.violations).toEqual([])
})

test('首页背景静止，减少动态效果时禁用通知箭头过渡', async ({ page }) => {
  await page.goto('/')
  expect(await page.locator('.app-canvas').evaluate((element) => getComputedStyle(element, '::before').animationName)).toBe('none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const arrow = page.getByRole('region', { name: '2027 年 CPA 考试报名' }).locator('[aria-hidden="true"]')
  const duration = await arrow.evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration))
  expect(duration).toBeLessThan(0.001)
})

test('题库下载到缓存后可离线刷新', async ({ page, context }) => {
  await page.goto('/#/bank')
  await expect(page.getByText('关于会计工作责任，下列表述中错误的是', { exact: false }).first()).toBeVisible()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.reload()
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  await expect(page.getByRole('heading', { name: '题库', exact: true })).toBeVisible()
  await context.setOffline(true)
  await page.goto('/#/')
  await expect(page.getByRole('region', { name: '公开题库一览' }).getByRole('link', { name: /税法.*章.*题/ })).toBeVisible()
  await page.goto('/#/notices')
  await expect(page.getByRole('heading', { name: '考试日程' })).toBeVisible()
  await page.goto('/#/bank')
  await page.reload()
  await expect(page.getByRole('heading', { name: '题库', exact: true })).toBeVisible()
  await expect(page.getByText('关于会计工作责任，下列表述中错误的是', { exact: false }).first()).toBeVisible()
})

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

test('题库长章节名称不会把下拉框撑出筛选列', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/#/bank')
  const chapter = page.getByRole('combobox', { name: '章节', exact: true })
  await expect(chapter.locator('option').nth(1)).toBeAttached()
  const fitsColumn = await chapter.evaluate((select) => {
    const column = select.closest('label')
    return column && select.getBoundingClientRect().width <= column.getBoundingClientRect().width
  })
  expect(fitsColumn).toBe(true)
})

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

test('首页背景静止，减少动态效果时禁用科目箭头过渡', async ({ page }) => {
  await page.goto('/')
  expect(await page.locator('.app-canvas').evaluate((element) => getComputedStyle(element, '::before').animationName)).toBe('none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const arrow = page.getByRole('region', { name: '公开题库一览' }).getByRole('link', { name: /^税法/ }).locator('[aria-hidden="true"]')
  const duration = await arrow.evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration))
  expect(duration).toBeLessThan(0.001)
})

test('减少透明度时导航、首页和弹窗使用实色背景', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', '使用 Chromium 模拟系统的透明度偏好')
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  })
  await page.goto('/')
  for (const surface of [page.getByRole('banner'), page.getByRole('region', { name: '公开题库一览' }), page.getByRole('contentinfo')]) {
    await expect(surface).toHaveCSS('backdrop-filter', 'none')
    await expect(surface).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  }
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCSS('backdrop-filter', 'none')
  await expect(page.getByRole('dialog')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
})

test('访客显式下载题库后可断网打开并开始练习', async ({ page, context }) => {
  await page.goto('/#/bank')
  await expect(page.getByText('关于会计工作责任，下列表述中错误的是', { exact: false }).first()).toBeVisible()
  await page.getByRole('button', { name: '下载当前题库' }).click()
  await expect(page.getByText('题库下载完成，可离线使用。')).toBeVisible()
  const savedFiles = await page.evaluate(async () => {
    await caches.delete('cpa-question-runtime-v1')
    await caches.delete('cpa-question-manifest-v1')
    const files = await (await caches.open('cpa-question-releases-v1')).keys()
    return files.map(({ url }) => new URL(url).pathname)
  })
  expect(savedFiles).toEqual(expect.arrayContaining([
    expect.stringMatching(/\/content\/manifest\.json$/),
    expect.stringMatching(/\/content\/releases\/[a-f0-9]{64}\/bank\.json$/),
  ]))

  await context.setOffline(true)
  const offlinePage = await context.newPage()
  await offlinePage.goto('/#/')
  await expect(offlinePage.getByRole('region', { name: '公开题库一览' }).getByRole('link', { name: /税法.*章.*题/ })).toBeVisible()
  await offlinePage.goto('/#/notices')
  await expect(offlinePage.getByRole('heading', { name: '考试日程' })).toBeVisible()
  await offlinePage.goto('/#/bank')
  await expect(offlinePage.getByText('关于会计工作责任，下列表述中错误的是', { exact: false }).first()).toBeVisible()
  await expect(offlinePage.getByText('当前题库已下载，可离线使用。')).toBeVisible()
  await offlinePage.getByRole('button', { name: '开始 10 题练习' }).click()
  await expect(offlinePage.getByRole('heading', { name: /练习 · 第 1 \/ 10 题/ })).toBeVisible()
})

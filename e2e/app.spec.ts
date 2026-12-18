import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const accountingStem = '关于会计工作责任，下列表述中错误的是'

async function startAccountingQuestion(page: Page) {
  await page.goto('/#/bank')
  await page.getByLabel('关键词或中英文术语').fill(accountingStem)
  await page.getByRole('button', { name: '开始 1 题练习' }).click()
}

const cloudConfigured = Boolean(process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_PUBLISHABLE_KEY)

test('公开首页展示六科导航和当前登录配置', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'CPA PASS', exact: true })).toBeVisible()
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'cpa.sde.run' })).toHaveAttribute('href', 'https://cpa.sde.run')
  const navigation = page.getByRole('navigation', { name: '主导航' })
  await expect(navigation.getByRole('link', { name: '首页', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(navigation.getByRole('link', { name: '题库', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link', { name: '模拟考试', exact: true })).toHaveCount(0)
  await expect(navigation.getByRole('link', { name: '考试通知', exact: true })).toHaveCount(0)
  await expect(navigation.getByRole('link', { name: '章节练习', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link')).toHaveCount(3)

  const subjects = page.getByRole('region', { name: '公开题库一览' })
  await expect(subjects.getByRole('link')).toHaveCount(6)
  await expect(subjects.getByRole('link', { name: /税法.*章.*题/ })).toBeVisible()
  expect(await page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name))).not.toContain('cpa-learning-guest')
  await expect(page.getByText('云端同步未配置')).toHaveCount(0)
  const login = page.getByRole('banner').getByRole('button', { name: '登录', exact: true })
  await login.click()
  const account = page.getByRole('dialog', { name: '学习账号' })
  if (cloudConfigured) {
    await expect(account.getByRole('button', { name: '使用 GitHub 登录' })).toBeEnabled()
  } else {
    await expect(account.getByRole('heading', { name: '云端同步未配置' })).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await expect(account).toHaveCount(0)
  await expect(login).toBeFocused()

  await expect(page.locator('script[src]')).toHaveAttribute('src', /^\.\/assets\//)
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.webmanifest')
  const serviceWorkerUrl = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    return registration.active?.scriptURL
  })
  expect(serviceWorkerUrl).toMatch(/\/sw\.js$/)

  await subjects.getByRole('link', { name: /^税法/ }).click()
  await expect(page).toHaveURL(/#\/bank\?subject=taxation$/)
  await page.getByRole('button', { name: '展开筛选' }).click()
  await expect(page.getByRole('combobox', { name: '科目', exact: true })).toHaveValue('taxation')
  await expect(navigation.getByRole('link', { name: '题库', exact: true })).toHaveAttribute('aria-current', 'page')

  await page.goto('/#/study')
  await expect(page.getByRole('heading', { name: '我的学习', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: cloudConfigured ? '登录 CPA PASS' : '云端同步未配置' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '六科进度' })).toHaveCount(0)

  await page.goto('/#/calendar')
  await expect(page.getByRole('heading', { name: cloudConfigured ? '登录 CPA PASS' : '云端同步未配置' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '学习日历' })).toHaveCount(0)
})

test('考试通知可从页尾打开，直接访问时也能显示', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: '跳到主要内容' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page).not.toHaveURL(/#main-content$/)

  await expect(page.getByRole('main').getByRole('link', { name: '查看报名与考试日程' })).toHaveCount(0)
  const footer = page.getByRole('contentinfo')
  await footer.getByRole('link', { name: '报名与考试日程' }).click()
  await expect(page).toHaveURL(/#\/notices$/)
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page.getByRole('heading', { name: '2027 年注册会计师考试报名与考试安排' })).toBeVisible()
  await expect(page.getByRole('link', { name: '查看中注协公告' })).toHaveAttribute('href', 'https://cpaexam.cicpa.org.cn/files/articlehtml/statichtml/01/000001A239ADE1E5E01E4E9F5D108989.html')
  await expect(page.getByText('5 月 10 日 08:00', { exact: true })).toBeVisible()
  await expect(page.getByText('补报名', { exact: true })).toBeVisible()
  await expect(page.getByText('6 月 7 日 08:00', { exact: true })).toBeVisible()
  await expect(page.getByText('每天 08:00–20:00', { exact: false })).toBeVisible()

  await page.reload()
  await footer.getByRole('button', { name: '返回顶部' }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: 'CPA PASS', exact: true })).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  await footer.getByRole('link', { name: '六科题库' }).click()
  await expect(page).toHaveURL(/#\/bank$/)
  await footer.getByRole('link', { name: '报名与考试日程' }).click()
  await expect(page.getByRole('heading', { name: '考试日程' })).toBeVisible()
})

test('HashRouter 未知地址可返回产品首页', async ({ page }) => {
  await page.goto('/#/missing')

  await expect(page.getByRole('heading', { name: '页面不存在' })).toBeVisible()
  await page.getByRole('link', { name: '返回首页' }).click()
  await expect(page).toHaveURL(/#\/$/)
  await expect(page.getByRole('heading', { name: 'CPA PASS', exact: true })).toBeVisible()
})

test('访客练习计时包含小数毫秒时仍可保存、恢复和交卷', async ({ page }) => {
  await page.addInitScript(() => {
    const now = performance.now.bind(performance)
    performance.now = () => Math.floor(now()) + (document.documentElement?.dataset.fractionalClock ? 0.25 : 0)
  })
  await startAccountingQuestion(page)
  const answer = page.getByRole('radio', { name: /出纳人员可以兼任会计软件管理工作/ })
  await expect(answer).toBeVisible()
  await page.evaluate(() => { document.documentElement.dataset.fractionalClock = 'true' })
  await answer.check()
  await expect(page.getByRole('status').filter({ hasText: '进度已保存' })).toBeVisible()

  await page.reload()
  await expect(answer).toBeChecked()
  const sessionUrl = page.url()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '首页', exact: true }).click()
  await page.getByRole('link', { name: '继续上次学习' }).click()
  await expect(page).toHaveURL(sessionUrl)
  await expect(answer).toBeChecked()
  await page.evaluate(() => { document.documentElement.dataset.fractionalClock = 'true' })
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()
  await expect(page.getByRole('heading', { name: '练习结果与解析' })).toBeVisible()
})

test('访客答错后自动进入个人错题集并显示展开解析', async ({ page }) => {
  await startAccountingQuestion(page)
  const chapterProgress = page.getByRole('region', { name: '章节进度' })
  await expect(chapterProgress).toContainText(/已完成 0 \/ \d+ 题 · 0%/)
  const wrongAnswer = page.getByRole('radio', { name: /单位负责人应对本单位会计工作/ })
  const correctAnswer = page.getByRole('radio', { name: /出纳人员可以兼任会计软件管理工作/ })
  await wrongAnswer.check()

  await expect(page.getByText('回答错误', { exact: true })).toBeVisible()
  await expect(page.locator('details').filter({ hasText: '答案与解析' })).toHaveAttribute('open', '')
  await expect(correctAnswer).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: '进度已保存' })).toBeVisible()
  await expect(chapterProgress).toContainText(/已完成 1 \/ \d+ 题/)
  await page.reload()
  await expect(wrongAnswer).toBeChecked()
  await expect(correctAnswer).toBeDisabled()
  await expect(chapterProgress).toContainText(/已完成 1 \/ \d+ 题/)
  const answerSheet = page.getByRole('navigation', { name: '答题卡' })
  await expect(page.getByRole('group', { name: '作答操作' })).toContainText('已作答 1 / 1')
  await expect(answerSheet.getByRole('button', { name: '转到第 1 题，回答错误' })).toContainText('×')
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()
  await expect(page.getByRole('region', { name: '成绩总览' })).toContainText('错误 1')
  await expect(page.getByRole('region', { name: '逐题结果' }).getByText('回答错误', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: '查看个人错题集' }).click()

  await expect(page.getByRole('heading', { name: '个人错题集' })).toBeVisible()
  await expect(page.getByRole('button', { name: '个人错题集 1' })).toBeVisible()
  await expect(page.getByText(accountingStem)).toBeVisible()
})

test('截图中的练习题可用键盘作答，桌面和手机首屏可见解析', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/#/bank')
  await page.getByLabel('关键词或中英文术语').fill('为消除或显著减少会计错配')
  await page.getByRole('button', { name: '开始 1 题练习' }).click()

  const option = page.getByRole('radio', { name: /B\s*谨慎性/ })
  await expect(option).toHaveAttribute('aria-keyshortcuts', '2')
  await page.keyboard.press('2')
  await expect(option).toBeChecked()
  await page.keyboard.press('2')
  await expect(option).not.toBeChecked()
  await page.keyboard.press('2')
  await page.keyboard.press('Enter')
  await expect(option).toBeDisabled()
  const analysis = page.locator('details').filter({ hasText: '答案与解析' })
  await expect(analysis).toBeInViewport({ ratio: 1 })
  await expect(analysis.getByText(/^正确答案 [A-D]/)).toBeVisible()
  const options = await page.getByRole('radio').all()
  const boxes = await Promise.all(options.map((control) => control.boundingBox()))
  expect(boxes).toHaveLength(4)
  for (const [i, box] of boxes.entries()) {
    expect(box!.x).toBe(boxes[0]!.x)
    if (i > 0) expect(box!.y).toBeGreaterThan(boxes[i - 1]!.y)
  }
  const [questionBox, analysisBox] = await Promise.all([page.getByRole('article').boundingBox(), analysis.boundingBox()])
  expect(analysisBox!.x).toBeCloseTo(questionBox!.x, 0)
  expect(analysisBox!.y).toBeGreaterThanOrEqual(questionBox!.y + questionBox!.height)

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(analysis).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('章节练习在桌面和手机上每行显示一章', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/#/practice?subject=accounting')
  const chapters = page.getByRole('region', { name: '按章练习' })
  const rows = chapters.getByRole('listitem')
  const subject = chapters.getByLabel('科目')
  const customPractice = chapters.getByRole('button', { name: '自定义组卷' })
  const longTitle = chapters.getByRole('heading', { name: '第六章 长期股权投资与合营安排' })
  const longRow = rows.filter({ has: page.getByRole('heading', { name: '第六章 长期股权投资与合营安排' }) })
  const progressText = /^已完成 \d+ \/ \d+ 题 \d+%$/
  const progress = longRow.getByText(progressText)
  const start = chapters.getByRole('button', { name: '开始练习 第六章 长期股权投资与合营安排' })
  await expect(longTitle).toBeVisible()
  await expect(start).toBeVisible()
  await expect(progress).toBeVisible()

  const desktopTitle = (await longTitle.boundingBox())!
  const desktopProgress = (await progress.boundingBox())!
  const firstProgress = (await rows.first().getByText(progressText).boundingBox())!
  expect(desktopProgress.x).toBe(firstProgress.x)
  expect(desktopProgress.x).toBeGreaterThan(desktopTitle.x + desktopTitle.width)
  expect(desktopProgress.y).toBeLessThan(desktopTitle.y + desktopTitle.height)

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    const sectionBox = (await chapters.boundingBox())!
    const boxes = await rows.evaluateAll((items) => items.map((item) => {
      const { top, bottom, left, width } = item.getBoundingClientRect()
      return { top, bottom, left, width }
    }))
    expect(boxes.length).toBeGreaterThan(1)
    let previousBottom = sectionBox.y
    for (const box of boxes) {
      expect(box.left).toBe(sectionBox.x)
      expect(box.width).toBe(sectionBox.width)
      expect(box.top).toBeGreaterThanOrEqual(previousBottom)
      previousBottom = box.bottom
    }
    const subjectBox = (await subject.boundingBox())!
    const customPracticeBox = (await customPractice.boundingBox())!
    expect(subjectBox.x + subjectBox.width).toBeLessThan(customPracticeBox.x)
    expect(subjectBox.y + subjectBox.height).toBeCloseTo(customPracticeBox.y + customPracticeBox.height)
    const titleBox = (await longTitle.boundingBox())!
    const startBox = (await start.boundingBox())!
    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(startBox.x)
    expect(startBox.x + startBox.width).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }

  await page.setViewportSize({ width: 320, height: 720 })
  const mobileTitle = (await longTitle.boundingBox())!
  const mobileProgress = (await progress.boundingBox())!
  const mobileStart = (await start.boundingBox())!
  expect(mobileProgress.x).toBe(mobileTitle.x)
  expect(mobileProgress.y).toBeGreaterThanOrEqual(mobileTitle.y + mobileTitle.height)
  expect(mobileProgress.x + mobileProgress.width).toBeLessThan(mobileStart.x)
  expect(mobileStart.x + mobileStart.width).toBeLessThanOrEqual(320)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('章节练习按章节、来源和题型随机组卷', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/practice?subject=taxation')
  await expect(page.getByRole('heading', { name: '章节练习' })).toBeVisible()
  await expect(page.getByRole('link', { name: '去题库手动选题' })).toHaveAttribute('href', '#/bank?subject=taxation')
  await expect(page.getByRole('region', { name: '筛选与组卷' }).getByLabel('章节')).toBeHidden()
  await page.getByRole('button', { name: '自定义组卷' }).click()
  await expect(page.getByRole('heading', { name: '筛选与组卷' })).toBeInViewport()
  await page.getByRole('button', { name: '展开筛选' }).click()
  await page.getByRole('combobox', { name: '章节', exact: true }).selectOption({ label: '第 12 章 · 第十二章 国际税收税务管理实务' })
  await page.getByLabel('随机抽题数量').selectOption('20')
  await page.getByRole('checkbox', { name: '斯尔·只做好题（税法）', exact: true }).check()
  await page.getByRole('checkbox', { name: '多选题', exact: true }).uncheck()
  await page.getByRole('checkbox', { name: '主观题', exact: true }).uncheck()
  await expect(page.getByRole('region', { name: '本次随机抽取 · 20 题' })).toBeVisible()
  await page.getByRole('button', { name: '收起筛选' }).click()
  await expect(page.getByRole('region', { name: '本次随机抽取 · 20 题' })).toBeVisible()
  await page.getByRole('button', { name: '开始随机练习' }).click()
  await expect(page).toHaveURL(/#\/session\//)
  await expect(page.getByRole('heading', { name: '练习 · 第 1 / 20 题' })).toBeVisible()
  await expect(page.getByRole('radio').first()).toBeVisible()
  await page.keyboard.press('ArrowRight')
  const heading = page.getByRole('heading', { name: '练习 · 第 2 / 20 题' })
  await expect(heading).toBeFocused()
  await expect(heading).toHaveCSS('outline-style', 'none')
})

test('手机和桌面答题卡按练习顺序连续展示题号并支持跳题', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/practice?subject=taxation')
  const chapters = page.getByRole('region', { name: '按章练习' })
  await chapters.getByRole('button', { name: /开始练习.*国际税收税务管理实务/ }).click()

  const toggle = page.getByRole('button', { name: '答题卡', exact: true })
  const sheet = page.getByRole('navigation', { name: '答题卡' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(sheet).toBeHidden()
  const numbers = Array.from({ length: 20 }, (_, index) => String(index + 1))
  await toggle.click()
  await expect(sheet.getByRole('button')).toHaveText(numbers)
  await sheet.getByRole('button', { name: '转到第 2 题，未作答' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('heading', { name: '练习 · 第 2 / 20 题' })).toBeFocused()
  await page.getByRole('group', { name: '作答操作' }).getByRole('button', { name: '上一题' }).click()
  await expect(page.getByRole('heading', { name: '练习 · 第 1 / 20 题' })).toBeFocused()

  const question = page.getByRole('article').first()
  const firstNumber = sheet.getByRole('button', { name: '转到第 1 题，未作答' })
  const lastNumber = sheet.getByRole('button', { name: '转到第 20 题，未作答' })
  for (const width of [1024, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    await expect(toggle).toBeHidden()
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('button')).toHaveText(numbers)
    const [sheetBox, questionBox] = await Promise.all([sheet.boundingBox(), question.boundingBox()])
    expect(sheetBox!.x + sheetBox!.width).toBeLessThan(questionBox!.x)
    expect(sheetBox!.y).toBeLessThan(questionBox!.y + questionBox!.height)
    expect(await sheet.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true)
    await expect(firstNumber).toBeInViewport({ ratio: 1 })
    await expect(lastNumber).toBeInViewport({ ratio: 1 })
    await lastNumber.click()
    await expect(lastNumber).toHaveAttribute('aria-current', 'step')
    await firstNumber.click()
    await expect(firstNumber).toHaveAttribute('aria-current', 'step')
  }

  await firstNumber.focus()
  await page.keyboard.press('Tab')
  const focusedNumber = sheet.locator('button:focus')
  await expect(focusedNumber).toBeFocused()
  await expect(focusedNumber).toHaveCSS('outline-style', 'solid')
})

test('100 题练习在键盘切题和恢复进度时显示当前题号', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto('/#/bank')
  await page.getByLabel('题目数量').fill('100')
  await page.getByRole('button', { name: '开始 100 题练习' }).click()

  const sheet = page.getByRole('navigation', { name: '答题卡' })
  const lastNumber = sheet.getByRole('button', { name: '转到第 100 题，未作答' })
  await expect(sheet.getByRole('button')).toHaveCount(100)
  const titles = await sheet.getByRole('heading').allTextContents()
  expect(titles).toEqual(['单选题', '多选题', '主观题'].filter((title) => titles.includes(title)))
  expect(titles.length).toBeGreaterThan(0)
  await expect(sheet.getByRole('button')).toHaveText(Array.from({ length: 100 }, (_, index) => String(index + 1)))
  expect(await sheet.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await sheet.getByRole('button', { name: '转到第 99 题，未作答' }).click()
  await sheet.evaluate((element) => { element.scrollTop = 0 })
  await page.keyboard.press('ArrowRight')
  await expect(lastNumber).toHaveAttribute('aria-current', 'step')
  await expect(lastNumber).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('status').filter({ hasText: '进度已保存' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: '练习 · 第 100 / 100 题' })).toBeVisible()
  await expect(lastNumber).toHaveAttribute('aria-current', 'step')
  await expect(sheet.getByRole('group').filter({ has: page.getByRole('button', { name: '转到第 100 题，未作答' }) }).getByRole('heading')).toBeInViewport({ ratio: 1 })
  await expect(lastNumber).toBeInViewport({ ratio: 1 })
})

test('题库自动组卷跳过其他练习中已保存的答案', async ({ page }) => {
  await page.goto('/#/bank')
  await page.getByLabel('题型').selectOption('single_choice')
  await page.getByLabel('题目数量').fill('1')
  await page.getByRole('button', { name: '开始 1 题练习' }).click()
  const questionCard = page.getByRole('article')
  const firstOption = questionCard.getByRole('radio').first()
  const originalText = await firstOption.locator('..').innerText()
  await firstOption.check()
  await expect(page.getByRole('status').filter({ hasText: '进度已保存' })).toBeVisible()

  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '题库', exact: true }).click()
  await page.getByLabel('题型').selectOption('single_choice')
  await page.getByLabel('题目数量').fill('1')
  await page.getByRole('button', { name: '开始 1 题练习' }).click()
  await expect(firstOption.locator('..')).not.toHaveText(originalText)
})

test('多选题至少选择两项，提交后才显示解析', async ({ page }) => {
  await page.goto('/#/bank')
  await page.getByLabel('题型').selectOption('multiple_choice')
  await page.getByLabel('题目数量').fill('1')
  await page.getByRole('button', { name: '开始 1 题练习' }).click()

  const analysis = page.locator('details').filter({ hasText: '答案与解析' })
  const options = page.getByRole('group', { name: '选择所有正确答案' }).getByRole('checkbox')
  await options.first().check()
  await expect(analysis).toHaveCount(0)
  await page.getByRole('group', { name: '作答操作' }).getByRole('button', { name: '提交本题' }).click()
  await expect(page.getByText('多选题至少选择 2 项，请再选择 1 项后提交', { exact: true })).toBeVisible()
  await expect(analysis).toHaveCount(0)
  await options.nth(1).check()
  await page.getByRole('group', { name: '作答操作' }).getByRole('button', { name: '提交本题' }).click()
  await expect(analysis).toBeVisible()
})

test('旧模拟考试地址跳转到题库，题库可按来源和年份筛选', async ({ page }) => {
  await page.goto('/#/exam')
  await expect(page).toHaveURL(/#\/bank$/)
  await page.getByLabel('来源').selectOption({ label: '斯尔·只做好题（会计）' })
  await page.getByLabel('年份').selectOption('2026')
  await expect(page.getByRole('navigation', { name: '题库分页' })).toBeVisible()
  await expect(page.getByRole('button', { name: '上一页' })).toBeDisabled()
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.getByRole('navigation', { name: '题库分页' }).getByRole('status')).toContainText('第 2 /')
  await page.getByLabel('年份').selectOption('2025')
  await expect(page.getByRole('heading', { name: '没有匹配题目' })).toBeVisible()

  await page.getByRole('combobox', { name: '科目', exact: true }).selectOption('financial_management')
  await page.getByLabel('来源').selectOption('all')
  await page.getByLabel('年份').selectOption('all')
  await page.getByLabel('关键词或中英文术语').fill('拟采用管理用报表进行财务分析')
  await expect(page.getByRole('table').first().getByRole('columnheader', { name: '资产负债表项目' })).toBeVisible()
})

test('主观题草稿交卷后可以按评分点完成自评', async ({ page }) => {
  await page.goto('/#/bank')
  await page.getByLabel('题型').selectOption('subjective')
  await page.getByLabel('关键词或中英文术语').fill('甲公司对投资性房地产采用公允价值模式进行后续计量')
  await page.getByRole('checkbox', { name: /选择题目：甲公司对投资性房地产采用公允价值模式/ }).check()
  await page.getByRole('button', { name: '练习已选 1 题' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const draft = '租赁负债按租赁付款额现值计量，并说明折现率选择。'
  await expect(page.getByRole('region', { name: '题目与作答要求' })).toBeVisible()
  await expect(page.getByRole('timer')).toContainText('本题剩余')
  await page.getByRole('textbox', { name: '作答内容' }).fill(draft)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByRole('button', { name: '保存草稿' }).click()
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()

  await expect(page.getByRole('heading', { name: '练习结果与解析' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '你的答案' })).toBeVisible()
  await expect(page.getByText(draft, { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '参考答案' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '作答内容' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await expect(page.getByRole('region', { name: '成绩总览' })).toContainText('待自评 1')
  const scores = page.getByRole('spinbutton')
  await expect(scores).toHaveCount(5)
  await scores.first().fill('1')
  await page.getByRole('button', { name: '保存自评（1 / 5 分）' }).click()
  await expect(page.getByRole('status').filter({ hasText: '自评已保存' })).toBeVisible()
  await expect(page.getByText('自评得分：1 / 5', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '成绩总览' })).toContainText('已自评 1')
  await expect(page.getByRole('region', { name: '逐题结果' }).getByText('已自评', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: '返回章节诊断' }).click()
  const panel = page.getByRole('region', { name: /章节诊断/ })
  await expect(panel).toContainText('主观题 · 得 1 / 5 分 · 失 4 分')
  await expect(panel).toContainText('满分 0 / 已评分 1 题')
  await expect(panel.getByLabel('补练题型')).toHaveValue('subjective')
})

test('游客从本章失分进入补弱，改对后诊断和训练复盘同步更新', async ({ page }) => {
  const finish = async () => {
    await page.getByRole('button', { name: '完成练习' }).click()
    await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()
    await expect(page.getByRole('region', { name: '训练复盘' })).toBeVisible()
  }
  await startAccountingQuestion(page)
  await page.getByRole('radio', { name: /单位负责人应对本单位会计工作/ }).check()
  await finish()
  await expect(page.getByText('首次作答 1 题')).toBeVisible()
  await page.getByRole('button', { name: '继续补弱 · 单选题' }).click()
  await expect(page.getByRole('heading', { name: '练习 · 第 1 / 10 题' })).toBeVisible()
  await page.getByRole('radio', { name: /单位负责人应对本单位会计工作/ }).check()
  await finish()
  await expect(page.getByText('仍有失分 1 题')).toBeVisible()
  await page.getByRole('link', { name: '返回章节诊断' }).click()
  const panel = page.getByRole('region', { name: '第一章 总论 章节诊断' })
  await expect(panel).toContainText('满分 0 / 已评分 1 题')
  await page.reload()
  await expect(panel).toContainText('单选题失分最多')
  await expect(panel).toContainText('1 题连续两次未拿满分')
  await expect(panel.getByRole('button', { name: '专项补弱 10 题' })).toBeVisible()
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await panel.getByLabel('训练题量').selectOption('5')
  await panel.getByRole('button', { name: '专项补弱 5 题' }).click()
  await expect(page.getByRole('heading', { name: '练习 · 第 1 / 5 题' })).toBeVisible()
  await page.getByRole('radio', { name: /出纳人员可以兼任会计软件管理工作/ }).check()
  await finish()
  await expect(page.getByText('已纠正 1 题')).toBeVisible()
  await page.getByRole('link', { name: '返回章节诊断' }).click()
  await expect(panel).toContainText('满分 1 / 已评分 1 题')
  await expect(panel.getByRole('button', { name: /专项补弱/ })).toHaveCount(0)
  await panel.getByRole('button', { name: '章节自测 10 题' }).click()
  await expect(page.getByRole('heading', { name: '练习 · 第 1 / 10 题' })).toBeVisible()
  await expect(page.getByText(accountingStem)).toHaveCount(0)
})

test('通过薄弱章节排名定位多选题失分并重练', async ({ page }) => {
  await page.goto('/#/bank?subject=accounting')
  await page.getByRole('combobox', { name: '章节', exact: true }).selectOption({ label: '第一章 总论' })
  await page.getByLabel('题型').selectOption('multiple_choice')
  await page.getByLabel('题目数量').fill('5')
  await page.getByRole('button', { name: '开始 5 题练习' }).click()
  for (let index = 1; index <= 5; index++) {
    await expect(page.getByRole('heading', { name: `练习 · 第 ${index} / 5 题` })).toBeVisible()
    const options = page.getByRole('group', { name: '选择所有正确答案' }).getByRole('checkbox')
    await options.first().check()
    await options.nth(1).check()
    if (index < 5) await page.keyboard.press('ArrowRight')
  }
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()
  await expect(page.getByRole('region', { name: '训练复盘' })).toContainText('首次作答 5 题')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '章节练习' }).click()
  await page.getByRole('region', { name: '薄弱章节排名' }).getByRole('button', { name: /第一章 总论/ }).click()
  const panel = page.getByRole('region', { name: '第一章 总论 章节诊断' })
  await expect(panel).toContainText('满分 0 / 已评分 5 题')
  await expect(panel).toContainText('多选题失分最多 · 10 分')
  await panel.getByText('查看本章错题（5）').click()
  await expect(panel.getByText(/失 2 分 · (漏选|错选)/)).toHaveCount(5)
  await panel.getByRole('button', { name: '重练' }).first().click()
  await expect(page.getByRole('heading', { name: '练习 · 第 1 / 1 题' })).toBeVisible()
  await expect(page.getByRole('group', { name: '选择所有正确答案' })).toBeVisible()
})

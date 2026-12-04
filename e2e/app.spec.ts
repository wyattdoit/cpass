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
  await expect(navigation.getByRole('link', { name: '考试通知', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link', { name: '章节练习', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link')).toHaveCount(4)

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

test('考试通知可从首页和页尾打开，直接访问时也能显示', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: '跳到主要内容' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page).not.toHaveURL(/#main-content$/)

  await page.getByRole('region', { name: '2027 年 CPA 考试报名' }).getByRole('link').click()
  await expect(page).toHaveURL(/#\/notices$/)
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page.getByRole('heading', { name: '2027 年注册会计师考试报名与考试安排' })).toBeVisible()
  await expect(page.getByRole('link', { name: '查看中注协公告' })).toHaveAttribute('href', 'https://cpaexam.cicpa.org.cn/files/articlehtml/statichtml/01/000001A239ADE1E5E01E4E9F5D108989.html')
  await expect(page.getByText('5 月 10 日 08:00', { exact: true })).toBeVisible()
  await expect(page.getByText('补报名', { exact: true })).toBeVisible()
  await expect(page.getByText('6 月 7 日 08:00', { exact: true })).toBeVisible()
  await expect(page.getByText('每天 08:00–20:00', { exact: false })).toBeVisible()

  await page.reload()
  const footer = page.getByRole('contentinfo')
  await footer.getByRole('button', { name: '返回顶部' }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: 'CPA PASS', exact: true })).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  await footer.getByRole('link', { name: '六科题库' }).click()
  await expect(page.getByRole('heading', { name: '题库', exact: true })).toBeVisible()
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
  const answer = page.getByRole('radio', { name: '出纳人员可以兼任会计软件管理工作', exact: true })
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
  const wrongAnswer = page.getByRole('radio', { name: /单位负责人应对本单位会计工作/ })
  const correctAnswer = page.getByRole('radio', { name: '出纳人员可以兼任会计软件管理工作', exact: true })
  await wrongAnswer.check()

  await expect(page.getByText('回答错误', { exact: true })).toBeVisible()
  await expect(page.locator('details').filter({ hasText: '答案与解析' })).toHaveAttribute('open', '')
  await expect(correctAnswer).toBeDisabled()
  await expect(page.getByRole('status').filter({ hasText: '进度已保存' })).toBeVisible()
  await page.reload()
  await expect(wrongAnswer).toBeChecked()
  await expect(correctAnswer).toBeDisabled()
  const answerSheet = page.getByRole('navigation', { name: '答题卡' })
  await expect(answerSheet.locator('xpath=preceding-sibling::*[1]')).toContainText('已作答 1 / 1')
  await expect(answerSheet.getByRole('button', { name: '转到第 1 题，回答错误' })).toHaveClass(/bg-red-50/)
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

  const option = page.getByRole('radio', { name: '谨慎性', exact: true })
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
  await expect(page.getByRole('radio', { name: '可靠性', exact: true })).toBeInViewport()

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(analysis).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('章节练习按章节、来源和题型随机组卷', async ({ page }) => {
  await page.goto('/#/practice?subject=taxation')
  await expect(page.getByRole('heading', { name: '章节练习' })).toBeVisible()
  await page.getByLabel('章节').selectOption({ label: '第 12 章 · 第十二章 国际税收税务管理实务' })
  await page.getByLabel('随机抽题数量').selectOption('20')
  await page.getByRole('checkbox', { name: '斯尔·只做好题（税法）', exact: true }).check()
  await page.getByRole('checkbox', { name: '多选题', exact: true }).uncheck()
  await page.getByRole('checkbox', { name: '主观题', exact: true }).uncheck()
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
  await page.getByRole('textbox', { name: '作答内容（最多 5000 字）' }).fill('租赁负债按租赁付款额现值计量，并说明折现率选择。')
  await page.getByRole('button', { name: '保存草稿' }).click()
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()

  await expect(page.getByRole('heading', { name: '练习结果与解析' })).toBeVisible()
  await expect(page.getByRole('region', { name: '成绩总览' })).toContainText('待自评 1')
  const scores = page.getByRole('spinbutton')
  await expect(scores).toHaveCount(5)
  await scores.first().fill('1')
  await page.getByRole('button', { name: '保存自评（1 / 5 分）' }).click()
  await expect(page.getByRole('status').filter({ hasText: '自评已保存' })).toBeVisible()
  await expect(page.getByText('自评得分：1 / 5', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '成绩总览' })).toContainText('已自评 1')
  await expect(page.getByRole('region', { name: '逐题结果' }).getByText('已自评', { exact: true })).toBeVisible()
})

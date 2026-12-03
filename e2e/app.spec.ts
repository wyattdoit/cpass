import { expect, test } from '@playwright/test'

const cloudConfigured = Boolean(process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_PUBLISHABLE_KEY)

test('公开首页展示六科导航和当前登录配置', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'CPA PASS', exact: true })).toBeVisible()
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'cpa.sde.run' })).toHaveAttribute('href', 'https://cpa.sde.run')
  const navigation = page.getByRole('navigation', { name: '主导航' })
  await expect(navigation.getByRole('link', { name: '首页', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(navigation.getByRole('link', { name: '题库', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link', { name: '模拟考试', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link', { name: '考试通知', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link', { name: '智能练习', exact: true })).toBeVisible()
  await expect(navigation.getByRole('link')).toHaveCount(5)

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
  await page.goto('/#/bank')
  await page.getByRole('button', { name: '开始 3 题练习' }).click()
  const answer = page.getByRole('radio', { name: '102 万元', exact: true })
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
  await page.goto('/#/bank')
  await page.getByRole('button', { name: '开始 3 题练习' }).click()
  await page.getByRole('radio', { name: '100 万元', exact: true }).check()

  await expect(page.getByText('回答错误', { exact: true })).toBeVisible()
  await expect(page.locator('details').filter({ hasText: '答案与解析' })).toHaveAttribute('open', '')
  await expect(page.getByRole('button', { name: '转到第 1 题，回答错误' })).toHaveClass(/bg-red-50/)
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()
  await page.getByRole('link', { name: '查看个人错题集' }).click()

  await expect(page.getByRole('heading', { name: '个人错题集' })).toBeVisible()
  await expect(page.getByRole('button', { name: '个人错题集 1' })).toBeVisible()
  await expect(page.getByText(/企业购入一台不需要安装的生产设备/)).toBeVisible()
})

test('智能练习在访客答错后把错题排在新题之前', async ({ page }) => {
  await page.goto('/#/bank?subject=accounting')
  await page.getByRole('button', { name: '开始 3 题练习' }).click()
  await page.getByRole('radio', { name: '100 万元', exact: true }).check()
  await expect(page.getByText('回答错误', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()
  await expect(page.getByRole('heading', { name: '练习结果与解析' })).toBeVisible()

  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '智能练习' }).click()
  await page.getByLabel('科目').selectOption('taxation')
  await expect(page).toHaveURL(/#\/practice\?subject=taxation$/)
  await page.getByLabel('科目').selectOption('accounting')
  await page.getByLabel('最多选几题').selectOption('1')
  const preview = page.getByRole('region', { name: '本次选题 · 1 题' })
  await expect(preview.getByText('错题 / 未掌握').locator('..').locator('dd')).toHaveText('1')
  await expect(preview.getByText('未做过').locator('..').locator('dd')).toHaveText('0')
  await page.getByRole('button', { name: '开始智能练习' }).click()
  await expect(page).toHaveURL(/#\/session\//)
  await expect(page.getByText(/企业购入一台不需要安装的生产设备/)).toBeVisible()
})

test('访客可以从导航开始模拟考试，刷新后继续作答并交卷', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '模拟考试' }).click()
  await expect(page.getByRole('heading', { name: '会计示例模拟卷（原创示例）' })).toBeVisible()
  await page.getByRole('button', { name: '开始考试', exact: true }).click()
  await expect(page.getByRole('timer')).toBeVisible()

  const answer = page.getByRole('radio', { name: '102 万元', exact: true })
  await answer.check()
  await page.getByRole('button', { name: '保存答案' }).click()
  await expect(page.getByRole('status').filter({ hasText: '进度已保存' })).toBeVisible()

  await page.reload()
  await expect(answer).toBeChecked()
  await expect(page.getByRole('timer')).toBeVisible()
  await page.getByRole('button', { name: '交卷', exact: true }).click()
  await page.getByRole('dialog', { name: '交卷' }).getByRole('button', { name: '确认提交' }).click()
  await expect(page.getByRole('heading', { name: '考试成绩与解析' })).toBeVisible()
})

test('主观题草稿交卷后可以按评分点完成自评', async ({ page }) => {
  await page.goto('/#/bank')
  await page.getByRole('button', { name: '开始 3 题练习' }).click()
  await page.getByRole('button', { name: '转到第 2 题，未作答' }).click()
  await page.getByRole('textbox', { name: '作答内容（最多 5000 字）' }).fill('租赁负债按租赁付款额现值计量，并说明折现率选择。')
  await page.getByRole('button', { name: '保存草稿' }).click()
  await page.getByRole('button', { name: '完成练习' }).click()
  await page.getByRole('dialog', { name: '完成练习' }).getByRole('button', { name: '确认提交' }).click()

  await expect(page.getByRole('heading', { name: '练习结果与解析' })).toBeVisible()
  const scores = page.getByRole('spinbutton')
  await expect(scores).toHaveCount(3)
  for (let index = 0; index < 3; index += 1) await scores.nth(index).fill('1')
  await page.getByRole('button', { name: '保存自评（3 / 6 分）' }).click()
  await expect(page.getByRole('status').filter({ hasText: '自评已保存' })).toBeVisible()
  await expect(page.getByText('自评得分：3 / 6', { exact: true })).toBeVisible()
})

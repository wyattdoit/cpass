import { expect, test } from '@playwright/test'

test('未配置账号时展示真实产品介绍且不伪造登录入口', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'CPA 学习空间', exact: true })).toBeVisible()
  await expect(page.getByText(/云端同步未配置|云端配置已就绪/)).toBeVisible()
  await expect(page.getByRole('button', { name: /登录/ })).toHaveCount(0)

  await expect(page.locator('script[src]')).toHaveAttribute('src', /^\.\/assets\//)
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.webmanifest')
  const serviceWorkerUrl = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    return registration.active?.scriptURL
  })
  expect(serviceWorkerUrl).toMatch(/\/sw\.js$/)
})

test('HashRouter 未知地址可返回产品首页', async ({ page }) => {
  await page.goto('/#/missing')

  await expect(page.getByRole('heading', { name: '页面不存在' })).toBeVisible()
  await page.getByRole('link', { name: '返回首页' }).click()
  await expect(page).toHaveURL(/#\/$/)
  await expect(page.getByRole('heading', { name: 'CPA 学习空间', exact: true })).toBeVisible()
})

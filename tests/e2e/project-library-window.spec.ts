import { expect, test } from '@playwright/test'

test('opens the project library in the chosen window', async ({ page, context }) => {
  await page.goto('/?example=complete')
  const choose = async () => {
    await page.locator('.project-switcher').click()
    await page.getByRole('button', { name: /Open another project/ }).click()
  }
  await choose()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await choose()
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: 'New window', exact: true }).click()
  await expect(await opened).toHaveURL('http://127.0.0.1:4173/')
  await expect(page).toHaveURL(/example=complete/)
  await choose()
  await page.getByRole('button', { name: 'This window', exact: true }).click()
  await expect(page).toHaveURL('http://127.0.0.1:4173/')
})

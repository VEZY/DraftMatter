import { expect, test } from '@playwright/test'
import axe from 'axe-core'

for (const width of [390, 1280]) {
  test.describe('Example at ' + width + 'px', () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: width < 500 })
    test('keeps the file search tappable and the citation picker local and keyboard accessible', async ({ page }) => {
      await page.goto('/demo')
      const manuscript = page.locator('.structured-manuscript-editor .ProseMirror, .structured-manuscript-editor.ProseMirror').first()
      await expect(manuscript).toBeVisible()
      await page.addScriptTag({ content: axe.source })
      const audit = async () => {
        const issues = await page.evaluate(async () => {
          const result = await (window as typeof window & { axe: typeof axe }).axe.run(document, {
            runOnly: { type: 'rule', values: ['color-contrast', 'target-size', 'scrollable-region-focusable'] },
          })
          return result.violations.map(issue => [issue.id, issue.nodes.map(n => n.target)])
        })
        expect(issues).toEqual([])
      }
      await audit()
      if (width < 500) {
        await expect(manuscript).toHaveAttribute('contenteditable', 'false')
        await page.getByRole('button', { name: 'More', exact: true }).tap()
        await page.getByRole('dialog', { name: 'Paper tools' }).getByRole('button', { name: 'Files', exact: true }).tap()
        const filter = page.getByLabel('Find a project file')
        await filter.tap()
        await expect(filter).toBeFocused()
        await filter.fill('outcomes')
        await expect(page.getByRole('button', { name: 'Open data/outcomes.csv', exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Close project files' }).tap()
        await expect(filter).toBeHidden()
        await page.locator('.phone-reading-tools').getByRole('button', { name: 'Edit', exact: true }).tap()
        await expect(manuscript).toHaveAttribute('contenteditable', 'true')
        await expect(page.locator('.toolbar-cite-button')).toBeVisible()
      }
      await manuscript.focus()
      await page.keyboard.press('Control+Shift+C')
      const dialog = page.getByRole('dialog', { name: 'Insert citation' })
      const query = dialog.getByLabel('Search citation sources')
      await expect(query).toBeFocused()
      await query.fill('Hardwicke')
      await expect(dialog.locator('.source-result')).toHaveCount(1)
      await audit()
      await page.keyboard.press('Shift+Tab')
      await expect(dialog.locator(':focus')).toHaveCount(1)
      await page.keyboard.press('Tab')
      await expect(query).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(manuscript).toBeFocused()
    })
  })
}

test.describe('Tour controls on touch screens', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('keeps the Insert menu in reach as the toolbar wraps', async ({ page }) => {
    await page.goto('/demo')
    await page.locator('.phone-reading-tools').getByRole('button', { name: 'Edit', exact: true }).tap()
    const insert = page.locator('.toolbar-insert-button')
    await insert.tap()
    const menu = page.locator('.toolbar-insert-menu')
    await expect(menu).toBeVisible()
    for (const width of [320, 500, 700, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(menu).toBeInViewport({ ratio: .99 })
      await expect.poll(async () => {
        const [button, popup] = await Promise.all([insert.boundingBox(), menu.boundingBox()])
        return !!button && !!popup && popup.x <= button.x && popup.x + popup.width >= button.x + button.width
      }).toBe(true)
    }
  })

  test('jumps to code, steps back and minimizes without ending the tour', async ({ page }) => {
    await page.goto('/demo?tour=1')
    const tour = page.locator('.example-tour')
    await tour.getByLabel('Tour chapter').selectOption({ label: 'Compute' })
    const code = page.locator('.topbar-code-workspace')
    await expect(code).toBeInViewport()
    await expect(code).toHaveClass(/example-tour-target/)
    await tour.getByRole('button', { name: 'Next', exact: true }).tap()
    await expect(page.locator('.code-workspace-drawer')).toBeInViewport({ ratio: .99 })
    await tour.getByRole('button', { name: 'Back', exact: true }).tap()
    await expect(code).toHaveClass(/example-tour-target/)
    await tour.getByLabel('Minimize tour').tap()
    await expect(tour.getByRole('heading')).toBeHidden()
    await tour.getByLabel('Expand tour').tap()
    await expect(tour.getByRole('heading')).toHaveText('Open Code & computation')
  })
})

import { expect, test } from '@playwright/test'
import { selectRenderedTextWithMouse } from './rendered-selection'

test('context menu formats, copies, cuts, pastes and restores selected prose', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => {
    localStorage.setItem('draftmatter.structured-source.v1', '# Paper\n\nAn editable sentence.')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  const paragraph = page.locator('.ProseMirror p').filter({ hasText: 'sentence.' })
  const menu = page.getByRole('menu', { name: 'Review selection' })
  const open = async () => {
    const point = await paragraph.evaluate(el => {
      const selection = document.getSelection()!
      const r = selection.getRangeAt(0).getBoundingClientRect()
      if (el.contains(selection.anchorNode) && r.height) return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      const bounds = el.getBoundingClientRect()
      return { x: bounds.x + 5, y: bounds.y + bounds.height / 2 }
    })
    await page.mouse.click(point.x, point.y, { button: 'right' })
  }
  await selectRenderedTextWithMouse(page, paragraph, 'editable')
  await open()
  await menu.getByRole('menuitem', { name: 'Bold' }).click()
  await expect(paragraph.locator('strong')).toHaveText('editable')
  await open()
  await menu.getByRole('menuitem', { name: 'Copy' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('editable')
  await open()
  await menu.getByRole('menuitem', { name: 'Cut' }).click()
  await expect(paragraph).not.toContainText('editable')
  await open()
  await menu.getByRole('menuitem', { name: 'Paste' }).click()
  await expect(paragraph.locator('strong')).toHaveText('editable')
  await open()
  await menu.getByRole('menuitem', { name: 'Undo' }).click()
  await expect(paragraph).not.toContainText('editable')
  await open()
  await menu.getByRole('menuitem', { name: 'Redo' }).click()
  await expect(paragraph.locator('strong')).toHaveText('editable')
})

import { expect, test } from '@playwright/test'
import { startSharedManuscript } from './shared-manuscript'
import { setTrackChanges } from './writing-tools'

for (const [object, selector, target] of [
  ['equation', '.structured-equation-display', '.structured-equation-render'],
  ['figure', '.structured-output-image', '.structured-output-content img'],
  ['table', '.structured-output-table', '.structured-output-content th'],
]) {
  test(`tracks the removal of one ${object} in the complete example through rejection and acceptance`, async ({ page }) => {
    await page.goto('/draft')
    await page.locator('.project-switcher').click()
    await page.getByRole('button', { name: /Open complete example/ }).click()
    await setTrackChanges(page)
    const editor = page.locator('.structured-editor-content')
    const objects = editor.locator(selector)
    const total = await objects.count()
    expect(total).toBeGreaterThan(0)
    const headingText = await editor.locator('h1,h2,h3').allTextContents()
    const manuscriptBody = () => page.evaluate(() => (localStorage.getItem('draftmatter.structured-source.v1') ?? '').split('::::: {.draftmatter-reviews')[0])
    await expect.poll(manuscriptBody).toContain('cell-r-figure')
    const original = await manuscriptBody()
    const blockSource = object === 'equation' ? /\n\$\$\n[^]*?\$\$ \{#eq-reproduction\}(?:\n:[^\n]+)?\n/
      : new RegExp('\\n<!-- dm-output:start cell="cell-' + (object === 'figure' ? 'r' : 'python') + '-' + object + '"[^]*?<!-- dm-output:end -->\\n')
    expect(original).toMatch(blockSource)
    const cards = page.locator('.portable-review-card')
    const existing = await cards.evaluateAll(elements => elements.map(element => element.id))
    const added = page.locator('.portable-review-card' + existing.map(id => ':not(#' + id + ')').join(''))
    for (const decision of ['Reject', 'Accept']) {
      await objects.first().locator(target).first().click()
      await page.keyboard.press('Delete')
      await expect(added).toHaveCount(1)
      await expect(objects).toHaveCount(total)
      await expect(objects.first()).toHaveClass(/dm-review-object-deletion/)
      await expect(added.locator('del')).toContainText(object === 'equation' ? 'Display equation' : object === 'figure' ? 'Figure' : 'Table')
      await expect(added).not.toContainText('dm-output:start')
      await objects.first().locator(target).first().click()
      await page.keyboard.press('Backspace')
      await expect(added).toHaveCount(1)
      await added.locator('.proposal-option').click()
      await added.getByRole('button', { name: decision, exact: true }).click()
      await expect(added).toHaveCount(0)
      await expect(objects).toHaveCount(decision === 'Reject' ? total : total - 1)
      await expect.poll(manuscriptBody).toBe(decision === 'Reject' ? original : original.replace(blockSource, ''))
    }
    await editor.locator('h1').first().click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(objects).toHaveCount(total)
    await expect(added).toHaveCount(1)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(added).toHaveCount(0)
    await expect(objects).toHaveCount(total - 1)
    await page.reload()
    await expect(objects).toHaveCount(total - 1)
    await expect(editor.locator('h1,h2,h3')).toHaveText(headingText)
    expect(await manuscriptBody()).toBe(original.replace(blockSource, ''))
  })
}

test('a coauthor can reject or accept a proposed figure removal from another browser', async ({ browser, baseURL }) => {
  const source = '# Canopy study\n\nBefore the figure.\n\n![Canopy](figures/canopy.svg){#fig-canopy}\n: Growth by treatment.\n\nAfter the figure.\n'
  const shared = await startSharedManuscript(browser, baseURL!, source)
  try {
    const author = await shared.open('editor')
    const reviewer = await shared.open('owner')
    await setTrackChanges(author)
    for (const decision of ['Reject', 'Accept']) {
      await author.bringToFront()
      await author.locator('.structured-figure-media img').click()
      await author.keyboard.press('Backspace')
      const card = reviewer.locator('.portable-review-card').filter({ hasText: 'Bea Stone' })
      await expect(card).toHaveCount(1)
      await reviewer.bringToFront()
      await card.locator('.proposal-option').click()
      await card.getByRole('button', { name: decision, exact: true }).click()
      for (const page of [author, reviewer]) {
        await expect(page.locator('.portable-review-card')).toHaveCount(0)
        await expect(page.locator('.structured-figure-media')).toHaveCount(decision === 'Reject' ? 1 : 0)
        await expect(page.locator('.structured-editor-content > p')).toHaveText(['Before the figure.', 'After the figure.'])
      }
    }
  } finally {
    await shared.close()
  }
})

import { expect, test } from '@playwright/test'
import { parseReviewMarkup } from '../../src/reviewMarkup'
import { projectPortableReviewSource } from '../../src/reviewProjector'
import { selectRenderedTextWithMouse } from './rendered-selection'
import { setTrackChanges } from './writing-tools'

for (const insideSuggestion of [false, true]) {
  test(`pasting two paragraphs over ${insideSuggestion ? 'pending wording' : 'accepted text'} in the complete paper changes only the selected words`, async ({ page }) => {
    await page.goto('/draft')
    await page.locator('.project-switcher').click()
    await page.getByRole('button', { name: /Open complete example/ }).click()
    const paragraph = page.locator('.structured-editor-content > p').filter({ hasText: 'Drought phenotyping is a useful demonstration' })
    const quote = 'publication object'
    const replacement = 'field notes.\n\nWe checked them twice'
    const saved = () => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
    await expect.poll(saved).toContain('Drought phenotyping is a useful demonstration')
    const baseline = projectPortableReviewSource(await saved(), { view: 'original' }).source!
    const originalChanges = parseReviewMarkup(await saved()).changes.map(change => change.id)
    await setTrackChanges(page)
    await selectRenderedTextWithMouse(page, paragraph, quote)
    if (insideSuggestion) {
      await page.keyboard.type('field notebooks')
      const wording = paragraph.locator('.dm-review-wording')
      await expect(wording).toHaveText('field notebooks')
      await selectRenderedTextWithMouse(page, wording, 'field notebooks')
    }
    await paragraph.evaluate((element, text) => {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, replacement)

    const added = () => saved().then(source => parseReviewMarkup(source).changes.filter(change => !originalChanges.includes(change.id)))
    await expect.poll(async () => (await added()).length).toBe(1)
    expect(projectPortableReviewSource(await saved(), { view: 'original' }).source).toBe(baseline)
    const card = page.locator('[data-review-balloon="' + (await added())[0].id + '"]')
    await card.locator('.proposal-option').click()
    await card.getByRole('button', { name: 'Accept', exact: true }).click()
    const expected = baseline.replace(quote, replacement)
    await expect.poll(async () => projectPortableReviewSource(await saved(), { view: 'original' }).source === expected).toBe(true)
    await page.reload()
    await expect(paragraph).toContainText('field notes.')
    await expect(page.locator('.structured-editor-content > p').filter({ hasText: 'We checked them twice' })).toContainText('We checked them twice. It also makes')
  })
}

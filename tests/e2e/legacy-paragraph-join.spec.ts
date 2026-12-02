import { expect, test } from '@playwright/test'
import { createReviewChange } from '../../src/reviewOperations'
import { DEFAULT_USER_SETTINGS } from '../../src/userSettings'
import { setTrackChanges } from './writing-tools'

test('a saved whitespace suggestion immediately before the next paragraph can be erased', async ({ page }) => {
  const { author } = DEFAULT_USER_SETTINGS
  const base = '# Study\n\nBefore.\n\nWe asked why.\n'
  const point = base.indexOf('\n\nWe')
  const inserted = createReviewChange(base, {
    start: point, end: point, kind: 'insert', proposal: '\n\nFirst  \nSecond  \nThird', author,
  }).document.source
  const boundary = inserted.indexOf('\n\nWe')
  const joined = createReviewChange(inserted, { start: boundary, end: boundary + 2, kind: 'delete', author }).document.source
  const beforeW = joined.indexOf('We asked')
  const saved = createReviewChange(joined, { start: beforeW, end: beforeW, kind: 'insert', proposal: '   \n', author }).document.source
  await page.addInitScript(saved => {
    localStorage.setItem('draftmatter.structured-source.v1', saved)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, saved)
  await page.goto('/draft')
  await setTrackChanges(page)
  const editor = page.locator('.structured-editor-content')
  const first = editor.locator('p').filter({ hasText: 'Before.' })
  const following = editor.locator('p').filter({ hasText: 'We asked' })
  await expect(following.locator('.dm-review-wording br:not(.ProseMirror-trailingBreak)')).toHaveCount(1)
  await following.scrollIntoViewIfNeeded()
  const pointOnW = await following.evaluate(el => {
    const text = Array.from(el.childNodes).find(n => n.textContent?.startsWith('We asked'))!
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 1)
    const box = range.getBoundingClientRect()
    return { x: box.left + .3, y: box.top + box.height / 2 }
  })
  await page.mouse.click(pointOnW.x, pointOnW.y)
  await page.keyboard.press('Backspace')
  await expect(following.locator('.dm-review-wording')).toHaveCount(0)
  await expect(following).toHaveText('We asked why.')
  await page.keyboard.press('Backspace')
  await expect(first.locator('.dm-review-wording')).toHaveText('FirstSecondThir')
  await page.keyboard.press('Enter')
  await page.keyboard.type('X')
  await expect(following).toHaveText('XWe asked why.')
  await expect(page.locator('[data-review-balloon]').filter({ hasText: 'Paragraph break' })).toHaveCount(0)
})

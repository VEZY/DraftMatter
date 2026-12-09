import { expect, test } from '@playwright/test'
import { createReviewChange } from '../../src/reviewOperations'

test('colors the duplicate citation and replaced words as deletions', async ({ page }) => {
  let source = '# Paper\n\nStudy [@study]. Old words. Duplicate [@study].'
  const author = { id: 'editor', name: 'Editor' }
  for (const [quote, kind] of [['[@study]', 'delete'], ['Old words', 'replace']] as const) {
    const start = source.lastIndexOf(quote, source.indexOf(':::::') < 0 ? source.length : source.indexOf(':::::'))
    source = createReviewChange(source, {
      start, end: start + quote.length, kind, author, proposal: kind === 'replace' ? 'New words' : undefined,
    }).document.source
  }
  await page.addInitScript(s => {
    localStorage.setItem('draftmatter.structured-source.v1', s)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, source)
  await page.goto('/draft')
  const editor = page.locator('.ProseMirror')
  const citations = editor.locator('.structured-citation')
  await expect(citations).toHaveCount(2)
  const red = 'rgb(164, 87, 64)'
  await expect(citations.last()).toHaveCSS('color', red)
  await expect(citations.last()).toHaveCSS('text-decoration-line', 'line-through')
  await expect(citations.first()).not.toHaveCSS('color', red)
  await expect(editor.locator('.dm-review-kind-replace').first()).toHaveCSS('color', red)
  await expect(editor.locator('.dm-review-proposal').filter({ hasText: 'New words' })).not.toHaveCSS('color', red)
})

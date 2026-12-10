import { expect, test } from '@playwright/test'
import { createReviewChange } from '../../src/reviewOperations'
import { parseReviewMarkup } from '../../src/reviewMarkup'

const prose = 'DraftMatter stores a manuscript as a Markdown or Quarto file within a project folder containing references, data, scripts and environment descriptions. Code is embedded in fenced blocks whose attributes identify the execution language, declared inputs and intended outputs.'

for (const level of [1, 2, 3]) {
  test(`renders a suggested paragraph after heading ${level} as body text`, async ({ page }, testInfo) => {
    const heading = `${'#'.repeat(level)} Methods`
    const manuscript = `${heading}\n\nExisting body paragraph.\n`
    const { document, change } = createReviewChange(manuscript, {
      start: heading.length, end: heading.length, kind: 'insert',
      proposal: `\n\n${prose}\n\n`, author: { id: 'editor', name: 'Editor' },
    })
    await page.addInitScript(source => {
      localStorage.setItem('draftmatter.structured-source.v1', source)
      localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    }, document.source)
    await page.goto('/draft')
    const proposal = page.locator(`.ProseMirror [data-proposal-id="${change.id}"]`)
    const body = page.locator('.ProseMirror p').filter({ hasText: 'Existing body paragraph.' })
    await expect(proposal).toHaveText(prose)
    for (const width of [1440, 650]) {
      await page.setViewportSize({ width, height: 960 })
      const style = await body.evaluate(element => {
        const computed = getComputedStyle(element)
        return { size: computed.fontSize, weight: computed.fontWeight, lineHeight: computed.lineHeight, spacing: computed.letterSpacing }
      })
      await expect(proposal).toHaveCSS('font-size', style.size)
      await expect(proposal).toHaveCSS('font-weight', style.weight)
      await expect(proposal).toHaveCSS('line-height', style.lineHeight)
      await expect(proposal).toHaveCSS('letter-spacing', style.spacing)
      await expect(proposal).toHaveCSS('display', 'block')
      await expect(proposal).toHaveCSS('text-decoration-line', 'underline')
    }
    await page.setViewportSize({ width: 1440, height: 960 })
    if (level === 2) await page.locator('.structured-editor-content').screenshot({ path: testInfo.outputPath('suggested-methods-paragraph.png') })
    const card = page.locator(`[data-review-balloon="${change.id}"]`)
    await card.getByRole('button', { name: 'Accept', exact: true }).click()
    await expect(page.locator(`.ProseMirror h${level}`)).toHaveText('Methods')
    await expect(page.locator('.ProseMirror p').filter({ hasText: prose })).toHaveText(prose)
    await expect.poll(async () => {
      const saved = await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
      return parseReviewMarkup(saved).changes.length
    }).toBe(0)
  })
}

test('keeps an inline title suggestion at heading size', async ({ page }) => {
  const manuscript = '## Methods\n\nExisting body paragraph.\n'
  const start = manuscript.indexOf('Methods')
  const { document, change } = createReviewChange(manuscript, {
    start, end: start + 'Methods'.length, kind: 'replace', proposal: 'Materials and methods',
    author: { id: 'editor', name: 'Editor' },
  })
  await page.addInitScript(source => {
    localStorage.setItem('draftmatter.structured-source.v1', source)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, document.source)
  await page.goto('/draft')
  const proposal = page.locator(`.ProseMirror [data-proposal-id="${change.id}"]`)
  const heading = page.locator('.ProseMirror h2')
  await expect(proposal).toHaveText('Materials and methods')
  const size = await heading.evaluate(element => getComputedStyle(element).fontSize)
  await expect(proposal).toHaveCSS('font-size', size)
  await expect(proposal).not.toHaveClass(/dm-review-paragraph/)
})

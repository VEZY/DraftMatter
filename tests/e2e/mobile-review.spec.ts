import { expect, test, type Page } from '@playwright/test'
import { startSharedManuscript } from './shared-manuscript'

const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const paper = '# Field notes\n\nWe found oak trees near the river.\n'
const annotation = '.structured-editor-content .dm-review-thread[data-review-anchor]'
test.use(phone)

// Playwright does not drag OS selection handles. Set the same DOM range the
// browser exposes after a long press, then use touch input for every action.
async function comment(page: Page) {
  const button = page.locator('button.phone-comment')
  await button.tap()
  await expect(page.getByText('Touch and hold a word', { exact: false })).toBeVisible()
  await page.locator('.structured-editor-content > p').first().evaluate(element => {
    const node = element.firstChild!
    const range = document.createRange()
    const start = node.textContent!.indexOf('oak trees')
    range.setStart(node, start)
    range.setEnd(node, start + 'oak trees'.length)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
  })
  await expect(button).toHaveClass(/ready/)
  await button.tap()
  const sheet = page.locator('dialog.mobile-review-sheet')
  await expect(sheet.locator('blockquote')).toHaveText('oak trees')
  await sheet.locator('textarea').fill('Which species?')
  await sheet.getByRole('button', { name: 'Add comment', exact: true }).tap()
  await expect(sheet).toContainText('Which species?')
  await sheet.getByRole('button', { name: 'Edit', exact: true }).tap()
  await sheet.getByLabel('Edit message').fill('Which oak species?')
  await sheet.getByRole('button', { name: 'Save', exact: true }).tap()
  await expect(sheet).toContainText('Which oak species?')
  await sheet.getByRole('button', { name: 'Close comments' }).tap()
  await expect(page.locator(annotation)).toHaveText('oak trees')
}

test('a reader can comment, edit their message and switch to typing without opening the discussion', async ({ page }) => {
  await page.addInitScript(source => {
    if (localStorage.getItem('draftmatter.structured-source.v1')) return
    localStorage.setItem('draftmatter.structured-source.v1', source)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, paper)
  await page.goto('/draft')
  const sheet = page.locator('dialog.mobile-review-sheet')
  const passage = page.locator(annotation)
  await comment(page)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).toContain('Which oak species?')
  await page.reload()
  await page.getByRole('button', { name: 'Review', exact: true }).tap()
  await expect(sheet.locator('.mobile-review-list button')).toHaveCount(1)
  await sheet.getByRole('button', { name: 'Close comments' }).tap()
  await passage.tap()
  await expect(sheet).toContainText('Which oak species?')
  await sheet.getByRole('button', { name: 'All comments and suggestions' }).tap()
  await sheet.locator('.mobile-review-list button').tap()
  await sheet.getByRole('button', { name: 'Close comments' }).tap()
  await page.locator('button.phone-edit').tap()
  await passage.tap()
  await expect(sheet).toBeHidden()
  const open = page.getByRole('button', { name: 'Open comment', exact: true })
  await expect(open).toBeVisible()
  await open.tap()
  await expect(sheet).toContainText('Which oak species?')
  await sheet.getByRole('button', { name: 'Close comments' }).tap()
  await passage.tap()
  await page.keyboard.type('XYZ')
  await page.locator('button.phone-edit').tap()
  await expect(page.locator('.structured-editor-content > p').first()).toContainText('XYZ')
  await expect(page.locator('.phone-reading')).toBeVisible()
})

test('comment-only collaborators can discuss a passage while viewers can only read it', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, paper)
  try {
    const owner = await shared.open('owner', undefined, { hasTouch: false, isMobile: false, viewport: { width: 1440, height: 960 } })
    const reviewer = await shared.open('commenter', undefined, phone)
    await expect(reviewer.locator('.phone-edit')).toHaveCount(0)
    await comment(reviewer)
    await expect(owner.locator(annotation)).toHaveText('oak trees')
    const viewer = await shared.open('viewer', undefined, phone)
    await expect(viewer.locator('.phone-comment, .phone-edit')).toHaveCount(0)
    await viewer.locator(annotation).tap()
    const sheet = viewer.locator('.mobile-review-sheet')
    await expect(sheet).toContainText('Which oak species?')
    await expect(sheet.getByRole('button', { name: /Edit|Reply|Delete/ })).toHaveCount(0)
  } finally {
    await shared.close()
  }
})

test('a reviewer can be first to open the paper and still receive live edits', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, paper)
  try {
    const reviewer = await shared.open('commenter', undefined, phone)
    await comment(reviewer)
    const owner = await shared.open('owner', undefined, phone)
    await owner.locator(annotation).tap()
    await expect(owner.locator('.mobile-review-sheet')).toContainText('Which oak species?')
    await owner.getByRole('button', { name: 'Close comments' }).tap()
    await owner.locator('button.phone-edit').tap()
    await owner.locator('.structured-editor-content > p').first().tap()
    await owner.keyboard.press('End')
    await owner.keyboard.type(' Near Seattle.')
    await expect(reviewer.locator('.structured-editor-content > p').first()).toContainText('Near Seattle.')
    await expect(reviewer.locator(annotation)).toHaveText('oak trees')
  } finally {
    await shared.close()
  }
})

test.describe('iPhone web app', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' })
  test('shows Safari instructions from the manuscript and keeps the reading position on edit', async ({ page }) => {
    await page.goto('/demo')
    await page.getByRole('button', { name: 'More', exact: true }).tap()
    const tools = page.getByRole('dialog', { name: 'Paper tools' })
    await tools.getByRole('button', { name: 'Install DraftMatter' }).tap()
    await expect(page.getByRole('dialog', { name: 'Install DraftMatter' })).toContainText('Add to Home Screen')
    await page.getByRole('button', { name: 'Close install instructions' }).tap()
    await tools.getByRole('button', { name: 'Close paper tools' }).tap()
    const note = page.locator(annotation).first()
    await note.evaluate(el => el.scrollIntoView({ block: 'center' }))
    const before = (await note.boundingBox())!.y
    await note.tap()
    await expect(page.locator('dialog.mobile-review-sheet')).toContainText('Methods reviewer')
    await page.getByRole('button', { name: 'Close comments' }).tap()
    await page.locator('button.phone-edit').tap()
    await expect(page.locator('.phone-reading')).toHaveCount(0)
    await expect.poll(async () => Math.abs((await note.boundingBox())!.y - before)).toBeLessThan(30)
  })
})

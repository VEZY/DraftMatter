import { expect, test } from '@playwright/test'
import { createReviewThread } from '../../src/reviewOperations'
import { parseReviewMarkup } from '../../src/reviewMarkup'
import { selectRenderedTextWithMouse } from './rendered-selection'

test('deleting the end of a comment preserves the remainder, and deleting the rest is undoable', async ({page}) => {
  const quote = 'First sentence. Last sentence.'
  const body = '# Paper\n\nBefore. ' + quote
  const source = createReviewThread(body, { start: body.indexOf(quote), end: body.length, author: {id:'dm-test',name:'Reviewer'}, message:'Check both sentences.' }).document.source
  await page.addInitScript(s => {
    localStorage.setItem('draftmatter.structured-source.v1', s)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, source)
  await page.goto('/draft')
  const paragraph = page.locator('.ProseMirror p').filter({ hasText: 'Before.' })
  const saved = async () => parseReviewMarkup(await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1')!))
  await selectRenderedTextWithMouse(page, paragraph, ' Last sentence.')
  await page.keyboard.press('Backspace')
  await expect(paragraph).toHaveText(/First sentence\.$/)
  await expect.poll(async () => (await saved()).ranges[0]?.complete).toBe(true)
  await selectRenderedTextWithMouse(page, paragraph, 'First sentence.')
  await page.keyboard.press('Backspace')
  await expect(paragraph).not.toContainText('First sentence.')
  await expect.poll(async () => (await saved()).threads[0]?.status).toBe('deleted')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(paragraph).toHaveText(/First sentence\.$/)
  await expect.poll(async () => (await saved()).threads[0]?.status).toBe('open')
})

test('Backspace from outside a comment deletes the visible final character on the first press', async ({page}) => {
  const body = '# Paper\n\nBefore. The original code makes those choices explicit.'
  const source = createReviewThread(body, { start: body.indexOf('The original'), end: body.length, author: {id:'dm-test', name:'Reviewer'}, message:'Same to answer the second question.' }).document.source
  await page.addInitScript(s => {
    localStorage.setItem('draftmatter.structured-source.v1', s)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, source)
  await page.goto('/draft')
  const paragraph = page.locator('.ProseMirror p').filter({ hasText: 'Before.' })
  const placeOutside = async () => {
    await paragraph.locator('[data-edge="end"]').evaluate(marker => {
      marker.closest<HTMLElement>('[contenteditable="true"]')!.focus()
      const range = document.createRange()
      range.setStartAfter(marker)
      range.collapse(true)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })
  }
  await placeOutside()
  await page.keyboard.press('Backspace')
  await expect(paragraph).toHaveText(/choices explicit$/)
  await placeOutside()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Backspace')
  await expect(paragraph).toHaveText(/choices explict$/)
  await expect.poll(async () => parseReviewMarkup(await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1')!)).ranges[0]?.complete).toBe(true)
})

import { expect, test, type Page } from '@playwright/test'
import { selectRenderedTextWithMouse } from './rendered-selection'
import { startSharedManuscript } from './shared-manuscript'
import { setTrackChanges } from './writing-tools'

const source = '# Survey\n\nNorth plot.\n\nSouth plot.\n\nMethods unchanged.\n'
const paragraphs = (page: Page) => page.locator('.structured-editor-content > p')
const cards = (page: Page) => page.locator('[data-review-balloon]')

async function replaceWord(page: Page, index: number, before: string, after: string) {
  await page.bringToFront()
  await selectRenderedTextWithMouse(page, paragraphs(page).nth(index), before)
  await page.keyboard.type(after)
}

async function visibleProse(page: Page) {
  return paragraphs(page).evaluateAll(elements => elements.map(element => {
    const copy = element.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.ProseMirror-yjs-cursor').forEach(cursor => cursor.remove())
    return copy.textContent
  }))
}

test('undo and Ctrl+Y keep independent plain edits from other authors', async ({ browser, baseURL }) => {
  const room = await startSharedManuscript(browser, baseURL!, source)
  try {
    const alice = await room.open('owner'), bea = await room.open('editor')
    const expectParagraphs = async (pages: Page[], north: string, south: string, methods: string) => {
      for (const page of pages) await expect.poll(() => visibleProse(page)).toEqual([north, south, methods])
    }
    await replaceWord(alice, 0, 'plot', 'canopy')
    await expectParagraphs([bea], 'North canopy.', 'South plot.', 'Methods unchanged.')
    await replaceWord(bea, 1, 'plot', 'roots')
    await expectParagraphs([alice], 'North canopy.', 'South roots.', 'Methods unchanged.')

    await bea.keyboard.press('Control+z')
    await expectParagraphs([bea, alice], 'North canopy.', 'South plot.', 'Methods unchanged.')
    await bea.keyboard.press('Control+z') // Bea's own history is now empty.
    await expectParagraphs([bea, alice], 'North canopy.', 'South plot.', 'Methods unchanged.')
    await replaceWord(alice, 2, 'unchanged', 'updated')
    await expectParagraphs([bea], 'North canopy.', 'South plot.', 'Methods updated.')
    await bea.bringToFront()
    await bea.keyboard.press('Control+y')
    await expectParagraphs([bea, alice, await room.open('viewer')], 'North canopy.', 'South roots.', 'Methods updated.')
  } finally { await room.close() }
})

for (const nested of [false, true]) {
  test(`undo and Ctrl+Y keep independent suggestions from other authors with a ${nested ? 'nested' : 'separate'} edit`, async ({ browser, baseURL }) => {
    const room = await startSharedManuscript(browser, baseURL!, source)
    try {
      const alice = await room.open('owner'), bea = await room.open('editor')
      await setTrackChanges(alice)
      await setTrackChanges(bea)
      await replaceWord(alice, 0, 'plot', 'upper canopy')
      const aliceCard = (page: Page) => cards(page).filter({ hasText: 'Alice Green' }).filter({ hasText: 'upper canopy' })
      await expect(aliceCard(bea).locator('ins')).toHaveText('upper canopy')
      const parentId = await aliceCard(bea).getAttribute('data-review-balloon')
      if (nested) {
        await bea.bringToFront()
        await selectRenderedTextWithMouse(bea, paragraphs(bea).first().locator(`[data-proposal-id="${parentId}"]`), 'canopy')
        await bea.keyboard.type('bough')
      } else {
        await replaceWord(bea, 1, 'plot', 'roots')
      }
      const beaCard = (page: Page) => cards(page).filter({ hasText: 'Bea Stone' })
      const beaWord = nested ? 'bough' : 'roots'
      await expect(beaCard(alice).locator('ins')).toHaveText(beaWord)
      const beaId = await beaCard(alice).getAttribute('data-review-balloon')

      if (nested) {
        await alice.bringToFront()
        await alice.keyboard.press('Control+z')
        await expect(alice.getByText(/another suggestion or comment uses this wording/i)).toBeVisible()
        for (const page of [alice, bea]) {
          await expect(aliceCard(page)).toHaveAttribute('data-review-balloon', parentId!)
          await expect(paragraphs(page).first().locator('.dm-review-nested-insertion')).toHaveText(beaWord)
        }
        await bea.bringToFront()
      }
      await bea.keyboard.press('Control+z')
      for (const page of [bea, alice]) {
        await expect.poll(() => cards(page).locator('ins').allTextContents()).toEqual(['upper canopy'])
        await expect(aliceCard(page)).toHaveAttribute('data-review-balloon', parentId!)
        await expect(paragraphs(page).first().locator(`[data-proposal-id="${parentId}"]`)).toHaveText('upper canopy')
      }
      await bea.keyboard.press('Control+z') // Remote proposals are outside Bea's empty undo history.
      await expect(aliceCard(bea)).toHaveAttribute('data-review-balloon', parentId!)
      await replaceWord(alice, 2, 'unchanged', 'updated')
      await expect(cards(bea).filter({ hasText: 'updated' }).locator('ins')).toHaveText('updated')
      await bea.bringToFront()
      await bea.keyboard.press('Control+y')
      for (const page of [bea, alice, await room.open('viewer')]) {
        await expect(cards(page)).toHaveCount(3)
        await expect(aliceCard(page)).toHaveAttribute('data-review-balloon', parentId!)
        await expect(cards(page).filter({ hasText: 'updated' })).toContainText('Alice Green')
        await expect(beaCard(page)).toHaveAttribute('data-review-balloon', beaId!)
        await expect(beaCard(page).locator('ins')).toHaveText(beaWord)
        if (nested) await expect(paragraphs(page).first().locator('.dm-review-nested-insertion')).toHaveText(beaWord)
        else await expect(paragraphs(page).nth(1).locator(`[data-proposal-id="${beaId}"]`)).toHaveText(beaWord)
      }
      if (nested) {
        await bea.bringToFront()
        await bea.keyboard.press('Control+z')
        await expect(beaCard(alice)).toHaveCount(0)
        await alice.bringToFront()
        await alice.keyboard.press('Control+z') // Withdraw Alice's later Methods edit first.
        await expect(cards(bea)).toHaveCount(1)
        await alice.keyboard.press('Control+z') // Removing Bea's child made the original parent undoable again.
        await expect(cards(bea)).toHaveCount(0)
        await expect.poll(() => visibleProse(bea)).toEqual(['North plot.', 'South plot.', 'Methods unchanged.'])
      }
    } finally { await room.close() }
  })
}

test('undo keeps a suggestion with another author’s anchored comment', async ({ browser, baseURL }) => {
  const room = await startSharedManuscript(browser, baseURL!, source)
  try {
    const alice = await room.open('owner'), bea = await room.open('editor')
    await setTrackChanges(alice)
    await replaceWord(alice, 0, 'plot', 'upper canopy')
    const wording = (page: Page) => paragraphs(page).first().locator('.dm-review-proposal')
    await expect(wording(bea)).toHaveText('upper canopy')
    await bea.bringToFront()
    await selectRenderedTextWithMouse(bea, wording(bea), 'upper')
    await bea.getByRole('button', { name: 'Add comment to selection' }).click()
    const comment = bea.getByRole('textbox', { name: 'Comment', exact: true })
    await comment.fill('Confirm the stratum.')
    await comment.press('ControlOrMeta+Enter')
    const thread = (page: Page) => cards(page).filter({ hasText: 'Confirm the stratum.' })
    await expect(thread(alice)).toContainText('Bea Stone')
    await alice.bringToFront()
    await alice.keyboard.press('Control+z')
    await expect(alice.getByText(/another suggestion or comment uses this wording/i)).toBeVisible()
    for (const page of [alice, bea, await room.open('viewer')]) {
      await expect(cards(page).filter({ hasText: 'Alice Green' }).locator('ins')).toHaveText('upper canopy')
      await thread(page).getByText('Confirm the stratum.').click()
      await expect(page.locator('.dm-review-proposal-comment.dm-review-active')).toHaveText('upper')
    }
  } finally { await room.close() }
})

test('undo follows the author’s typing order across ordinary text and suggestions', async ({ browser, baseURL }) => {
  const room = await startSharedManuscript(browser, baseURL!, source)
  try {
    const alice = await room.open('owner'), bea = await room.open('editor')
    await replaceWord(bea, 0, 'plot', 'field')
    await expect.poll(() => visibleProse(alice)).toContain('North field.')
    await setTrackChanges(bea)
    await replaceWord(bea, 1, 'plot', 'roots')
    await expect(cards(alice).locator('ins')).toHaveText('roots')
    await replaceWord(alice, 2, 'unchanged', 'updated')
    await expect.poll(() => visibleProse(bea)).toContain('Methods updated.')
    await bea.bringToFront()
    await bea.keyboard.press('Control+z')
    for (const page of [alice, bea]) {
      await expect(cards(page)).toHaveCount(0)
      await expect.poll(() => visibleProse(page)).toEqual(['North field.', 'South plot.', 'Methods updated.'])
    }
    await bea.keyboard.press('Control+z')
    await expect.poll(() => visibleProse(alice)).toEqual(['North plot.', 'South plot.', 'Methods updated.'])
    await bea.keyboard.press('Control+y')
    await expect.poll(() => visibleProse(alice)).toEqual(['North field.', 'South plot.', 'Methods updated.'])
    await expect(cards(alice)).toHaveCount(0)
    await bea.keyboard.press('Control+y')
    for (const page of [alice, bea, await room.open('viewer')]) {
      await expect(cards(page).locator('ins')).toHaveText('roots')
      await expect.poll(() => visibleProse(page)).toContain('North field.')
      await expect.poll(() => visibleProse(page)).toContain('Methods updated.')
    }
  } finally { await room.close() }
})

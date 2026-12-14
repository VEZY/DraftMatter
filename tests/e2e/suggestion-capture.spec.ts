import { decideFromToolbar, setTrackChanges, showWritingTools } from './writing-tools'
import { selectRenderedTextWithMouse } from './rendered-selection'
import { expect, test, type Locator } from '@playwright/test'

async function expectManuscriptCaretIn(wording: Locator) {
  await expect(wording).toBeVisible()
  await expect.poll(() => wording.evaluate(element =>
    element.closest('.structured-editor-content') === document.activeElement
      && element.contains(document.getSelection()?.focusNode ?? null),
  )).toBe(true)
}


const source = `# Suggestion capture

Replace this sentence.

Paste over this sentence.

Delete this sentence.

Insert after this sentence.

We recorded publication object.

Format this phrase.

Promote this paragraph.
`

async function reviewChangeCount(page: import('@playwright/test').Page) {
  return page.evaluate(() => (localStorage.getItem('draftmatter.structured-source.v1')?.match(/\.dm-change\b/g) ?? []).length)
}

async function waitForChangeCount(page: import('@playwright/test').Page, count: number) {
  await expect.poll(() => reviewChangeCount(page)).toBe(count)
}

test('resuming a saved suggestion with rapid multiline typing keeps every letter and the caret in the introduction', async ({ page }) => {
  // Exercise every keystroke on the full paper without the onboarding overlay.
  test.slow()
  await page.goto('/demo?tour=0')
  await setTrackChanges(page)
  const paragraph = page.locator('.structured-editor-content > p').filter({ hasText: 'Scientific articles are intended to remain accessible' })
  await selectRenderedTextWithMouse(page, paragraph, 'interpret differences between studies.')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type(' right here')
  const wording = paragraph.locator('.dm-review-wording')
  // Wait for the pending typing group to become a portable suggestion before resuming.
  await expect(wording).toHaveText('right here')
  const id = await wording.getAttribute('data-proposal-id')
  const lines = ['First line of new evidence', 'Second line remains visible']
  for (const line of lines) {
    await page.keyboard.press('Enter')
    await page.keyboard.type(line, { delay: 18 })
  }
  await expect(wording).toHaveText('right here' + lines.join(''))
  await expect(wording).toHaveAttribute('data-proposal-id', id!)
  await expect(wording.locator('br:not(.ProseMirror-trailingBreak)')).toHaveCount(2)
  await expectManuscriptCaretIn(wording)
})

test('tracks a paragraph join without changing the earlier proposed paragraph', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('draftmatter.structured-source.v1', '# Study\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  await setTrackChanges(page)
  const second = page.locator('.structured-editor-content > p').filter({ hasText: 'Second paragraph.' })
  await selectRenderedTextWithMouse(page, second, 'Second paragraph.')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  const wording = second.locator('.dm-review-wording')
  await page.keyboard.type('New text')
  await page.keyboard.press('Enter')
  await expect(wording.locator('br:not(.ProseMirror-trailingBreak)')).toHaveCount(1)
  await page.keyboard.press('Backspace')
  await expect(wording).toHaveText('New text')
  await expect(wording.locator('br')).toHaveCount(0)
  const third = page.locator('.structured-editor-content > p').filter({ hasText: 'Third paragraph.' })
  await selectRenderedTextWithMouse(page, third, 'Third paragraph.')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Backspace')
  await expect(wording).toHaveText('New text')
  const join = page.locator('[data-review-balloon]').filter({ hasText: 'Paragraph break' })
  await expect(join).toBeVisible()
  await expect.poll(() => third.evaluate(element => element.contains(document.getSelection()?.focusNode ?? null))).toBe(true)
  await join.locator('.proposal-option').click()
  await join.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(second).toContainText('Third paragraph.')
  await expect(wording).toHaveText('New text')
})

for (const suggestedText of ['Suggested text', '']) {
  test(`Backspace before the next paragraph removes tracked blank lines ${suggestedText ? 'after suggested text' : 'in an empty suggestion'}`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('draftmatter.structured-source.v1', '# Study\n\nEarlier paragraph.\n\nWe measured growth.\n')
      localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    })
    await page.goto('/draft')
    await setTrackChanges(page)
    const earlier = page.locator('.structured-editor-content > p').filter({ hasText: 'Earlier paragraph.' })
    await selectRenderedTextWithMouse(page, earlier, 'Earlier paragraph.')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    if (suggestedText) await page.keyboard.type(suggestedText)
    for (let line = 0; line < 3; line++) await page.keyboard.press('Enter')
    const wording = earlier.locator('.dm-review-wording')
    const breaks = wording.locator('br:not(.ProseMirror-trailingBreak)')
    await expect(breaks).toHaveCount(3)

    const next = page.locator('.structured-editor-content > p').filter({ hasText: 'We measured growth.' })
    await selectRenderedTextWithMouse(page, next, 'We measured growth.')
    await page.keyboard.press('ArrowLeft')
    for (let remaining = 2; remaining >= 0; remaining--) {
      await page.keyboard.press('Backspace')
      await expect(breaks).toHaveCount(remaining)
      await expect.poll(() => next.evaluate(element => element.contains(document.getSelection()?.focusNode ?? null))).toBe(true)
    }
    if (suggestedText) {
      await expect(wording).toHaveText(suggestedText)
      await waitForChangeCount(page, 1)
    } else {
      await page.keyboard.press('Backspace')
      await expect(wording).toHaveCount(0)
      await waitForChangeCount(page, 0)
    }
    await expect(next).toHaveText('We measured growth.')
  })
}

test('previews a tracked equation change as math and accepts or rejects it intact', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('draftmatter.structured-source.v1', '# Study\n\nA short introduction with $y = 4$.\n\n$$\nx = 1\n$$ {#eq-fit}\n: Fitted response.\n\nSee @eq-fit.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  await setTrackChanges(page)
  const equation = page.locator('#eq-fit')
  for (const decision of ['Reject', 'Accept']) {
    await equation.getByRole('button', { name: 'Edit display equation eq-fit' }).click()
    await equation.getByRole('textbox', { name: 'Display equation eq-fit TeX' }).fill('x = 1 + 2')
    await equation.getByRole('button', { name: 'Save equation' }).click()
    await expect(equation.locator('annotation')).toHaveText('x = 1 + 2')
    await expect(equation.locator('.structured-equation-number')).toHaveText('(1)')
    await expect(equation.locator('.structured-equation-caption')).toHaveText('Equation 1. Fitted response.')
    await expect(page.locator('.structured-editor-content .dm-review-proposal annotation')).toHaveCount(0)
    if (decision === 'Reject') {
      await page.getByRole('button', { name: 'Review options', exact: true }).click()
      const options = page.getByRole('dialog', { name: 'Review options', exact: true })
      await options.getByRole('button', { name: 'Original text', exact: true }).click()
      await expect(equation.locator('annotation')).toHaveText('x = 1')
      await options.getByRole('button', { name: 'In text', exact: true }).click()
      await expect(equation.locator('annotation')).toHaveText('x = 1 + 2')
      await expect(page.locator('.structured-editor-content .dm-review-proposal annotation')).toHaveCount(0)
      await options.getByRole('button', { name: 'Margin notes', exact: true }).click()
      await options.getByRole('button', { name: 'Close review options', exact: true }).click()
    }
    const card = page.locator('[data-review-balloon]').filter({ has: page.locator('ins .review-equation-preview') })
    await expect(card.locator('ins annotation')).toHaveText('x = 1 + 2')
    await card.locator('.proposal-option').click()
    await card.getByRole('button', { name: decision, exact: true }).click()
    await expect(equation.locator('annotation')).toHaveText(decision === 'Accept' ? 'x = 1 + 2' : 'x = 1')
  }
  const inline = page.locator('.structured-equation-inline')
  await inline.getByRole('button', { name: 'Edit inline equation' }).press('Enter')
  await inline.getByRole('textbox', { name: 'Inline equation TeX' }).fill('y = 4 + 2')
  await inline.getByRole('button', { name: 'Save equation' }).click()
  const card = page.locator('[data-review-balloon]').filter({ has: page.locator('ins .review-equation-preview') })
  await expect(card.locator('ins annotation')).toHaveText('y = 4 + 2')
  await card.locator('.proposal-option').click()
  await card.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(inline.locator('annotation')).toHaveText('y = 4 + 2')
})

test.describe('DM-P4-02 rendered suggestion transactions', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((portableSource) => {
      localStorage.setItem('draftmatter.structured-source.v1', portableSource)
      localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    }, source)
    await page.goto('/draft')
    await setTrackChanges(page)
  })

  test('groups typing, paste, deletion, and insertion without changing accepted prose', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const manuscript = page.getByRole('article', { name: 'Editable manuscript' })

    await manuscript.getByText('Replace this sentence.', { exact: true }).selectText()
    await page.keyboard.type('A carefully replaced sentence.')
    await waitForChangeCount(page, 1)

    await manuscript.getByText('Paste over this sentence.', { exact: true }).selectText()
    await page.evaluate(() => navigator.clipboard.writeText('A pasted replacement sentence.'))
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V')
    await waitForChangeCount(page, 2)

    await manuscript.getByText('Delete this sentence.', { exact: true }).selectText()
    await page.keyboard.press('Backspace')
    await waitForChangeCount(page, 3)

    await manuscript.getByText('Insert after this sentence.', { exact: true }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Added detail.')
    await waitForChangeCount(page, 4)

    const portable = await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
    expect(portable.match(/data-kind="replace"/g)).toHaveLength(2)
    expect(portable.match(/data-kind="delete"/g)).toHaveLength(1)
    expect(portable.match(/data-kind="insert"/g)).toHaveLength(1)
    expect(portable).toContain('A carefully replaced')
    expect(portable).toContain('A pasted replacement')
    expect(portable).toContain('Added detail.')

    await expect(manuscript.locator('.dm-review-change').filter({ hasText: 'Replace this' })).toBeVisible()
    await expect(manuscript.locator('.dm-review-change').filter({ hasText: 'Paste over this' })).toBeVisible()
    await expect(manuscript.locator('.dm-review-change').filter({ hasText: 'Delete this sentence.' })).toBeVisible()
    await expect(manuscript.locator('.structured-editor-content p').filter({ hasText: 'Insert after this sentence.' })).toContainText('Insert after this sentence.')
    await expect(page.getByRole('complementary', { name: 'Manuscript comments' }).getByText('A carefully replaced')).toBeVisible()
  })

  test('marks a suffix on its first painted frame and shows only the added letter in the margin', async ({ page }, testInfo) => {
    const passage = page.locator('.ProseMirror p').filter({ hasText: 'recorded publication object' })
    await selectRenderedTextWithMouse(page, passage, 'object')
    await page.keyboard.press('ArrowRight')
    await passage.evaluate(() => {
      document.addEventListener('beforeinput', () => {
        requestAnimationFrame(() => {
          const mark = document.querySelector('.ProseMirror .dm-review-insertion')
          const text = mark?.querySelector('textarea')?.value ?? mark?.textContent
          document.body.dataset.suffixAtFirstPaint = mark ? `${text}:${getComputedStyle(mark).textDecorationLine}` : 'unmarked'
        })
      }, { once: true, capture: true })
    })
    await page.keyboard.type('s')
    await expect(page.locator('body')).toHaveAttribute('data-suffix-at-first-paint', 's:underline')

    const note = page.locator('.review-margin [data-review-balloon]')
    await expect(note.locator('ins')).toHaveText('s')
    await expect(note.locator('del')).toHaveCount(0)
    await expect(note).not.toContainText('Point review')
    await expect(passage.locator('.dm-review-point')).toHaveCount(0)
    const marked = passage.locator('.dm-review-proposal.dm-review-insertion')
    await expect(marked).toBeVisible()
    expect(await marked.evaluate((element) => getComputedStyle(element, '::before').content)).toBe('none')

    const line = await passage.boundingBox()
    const card = await note.boundingBox()
    if (line && card) {
      const x = Math.floor(Math.min(line.x, card.x)) - 8
      const y = Math.floor(Math.min(line.y, card.y)) - 8
      await page.screenshot({ path: testInfo.outputPath('tracked-suffix.png'), clip: {
        x, y, width: Math.ceil(Math.max(line.x + line.width, card.x + card.width)) - x + 8,
        height: Math.ceil(Math.max(line.y + line.height, card.y + card.height)) - y + 8,
      } })
    }
    await decideFromToolbar(page.getByRole('button', { name: 'Accept and go to next change' }))
    await expect(passage).toHaveText('We recorded publication objects.')
    await expect(note).toHaveCount(0)
  })

  test('continues typing in the same suggestion after a pause, with undo and redo', async ({ page }) => {
    const passage = page.locator('.ProseMirror p').filter({ hasText: 'recorded publication object' })
    await selectRenderedTextWithMouse(page, passage, 'object')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.type('s')
    const wording = passage.locator('.dm-review-wording')
    await expectManuscriptCaretIn(wording)
    const originalId = await wording.getAttribute('data-proposal-id')
    await page.keyboard.type('!')
    const note = page.locator('.review-margin [data-review-balloon]')
    await expect(note.locator('ins')).toHaveText('s!')
    await expect(wording).toHaveAttribute('data-proposal-id', originalId!)
    await page.keyboard.press('ControlOrMeta+z')
    await expect(note.locator('ins')).toHaveText('s')
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(note.locator('ins')).toHaveText('s!')
    await decideFromToolbar(page.getByRole('button', { name: 'Accept and go to next change' }))
    await expect(passage).toHaveText('We recorded publication objects!.')
  })

  test('reenters and formats an insertion, then comments on its selected words', async ({ page }) => {
    const passage = page.locator('.structured-editor-content > p').filter({ hasText: 'recorded publication object' })
    await selectRenderedTextWithMouse(page, passage, 'object')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.type('dhte')
    const wording = passage.locator('.dm-review-wording')
    await expectManuscriptCaretIn(wording)
    const id = await wording.getAttribute('data-proposal-id')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('a')
    await expect(wording).toHaveText('date')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('textbox', { name: 'Rendered manuscript editor' })).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    if (!await wording.evaluate(element => element.contains(document.getSelection()?.focusNode ?? null))) await page.keyboard.press('ArrowLeft')
    await expectManuscriptCaretIn(wording)

    await page.getByText('Promote this paragraph.', { exact: true }).click()
    await wording.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+b')
    await expect(wording.locator('strong')).toHaveText('date')
    await showWritingTools(page)
    await page.getByRole('button', { name: 'Italic', exact: true }).click()
    await expect(wording.locator('em')).toHaveText('date')
    await expect(wording).toHaveAttribute('data-proposal-id', id!)
    await waitForChangeCount(page, 1)

    // Formatting leaves the entire word selected. Dragging from inside that
    // selection may move the text instead of starting a new selection.
    await page.keyboard.press('ArrowLeft')
    await selectRenderedTextWithMouse(page, wording, 'at')
    await page.getByRole('button', { name: 'Add comment to selection' }).click()
    const comment = page.getByRole('textbox', { name: 'Comment', exact: true })
    await comment.fill('Please check these letters.')
    await comment.press('ControlOrMeta+Enter')
    const balloon = page.locator('[data-review-balloon]').filter({ hasText: 'Please check these letters.' })
    await expect(balloon).toBeVisible()
    await balloon.getByText('Please check these letters.').click()
    const blue = wording.locator('.dm-review-proposal-comment.dm-review-active')
    await expect(blue).toHaveText('at')
    const savedSource = () => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
    await expect.poll(savedSource).toContain('***date***')
    await expect.poll(savedSource).toContain('dm-proposal-target')
    await decideFromToolbar(page.getByRole('button', { name: 'Accept and go to next change' }))
    const formatted = passage.locator('strong em, em strong')
    await expect.poll(() => formatted.evaluate(element => {
      const copy = element.cloneNode(true) as Element
      copy.querySelectorAll('button').forEach(button => button.remove())
      return copy.textContent
    })).toBe('date')
    await expect(balloon).toBeVisible()
    await balloon.getByText('Please check these letters.').click()
    await expect(passage.locator('.dm-review-thread.dm-review-active')).toHaveText('at')
    await expect.poll(savedSource).not.toContain('dm-proposal-target')
  })

  test('highlights a tracked insertion inside an ordinary comment range', async ({ page }) => {
    const passage = page.locator('.structured-editor-content > p').filter({ hasText: 'We recorded' })
    await selectRenderedTextWithMouse(page, passage, 'publication object')
    await page.getByRole('button', { name: 'Add comment to selection' }).click()
    const comment = page.getByRole('textbox', { name: 'Comment', exact: true })
    await comment.fill('Check the publication terminology.')
    await comment.press('ControlOrMeta+Enter')
    const note = page.locator('[data-review-balloon]').filter({ hasText: 'Check the publication terminology.' })
    await expect(note).toBeVisible()
    await selectRenderedTextWithMouse(page, passage, 'publication')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.type('s')
    await expect(passage.locator('.dm-review-proposal.dm-review-insertion')).toHaveText('s')
    await note.getByText('Check the publication terminology.').click()
    await expect(passage.locator('.dm-review-insertion.dm-review-proposal-comment.dm-review-active')).toHaveText('s')
  })

  test('captures toolbar formatting and block structure without changing accepted prose', async ({ page }) => {
    const manuscript = page.getByRole('article', { name: 'Editable manuscript' })

    await manuscript.getByText('Format this phrase.', { exact: true }).selectText()
    await showWritingTools(page)
    await page.getByRole('button', { name: 'Bold' }).click()
    await waitForChangeCount(page, 1)

    await manuscript.getByText('Promote this paragraph.', { exact: true }).selectText()
    await showWritingTools(page)
    await page.getByLabel('Block style').selectOption('heading-2')
    await waitForChangeCount(page, 2)

    const portable = await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
    expect(portable).toContain('data-kind="format"')
    expect(portable).toContain('data-kind="structural"')
    expect(portable).toContain('**Format this phrase.**')
    expect(portable).toContain('## Promote this paragraph.')
    const acceptedFormat = manuscript.locator('.dm-review-change').filter({ hasText: 'Format this phrase.' })
    await expect(acceptedFormat).toBeVisible()
    await expect(acceptedFormat).not.toHaveCSS('font-weight', '700')
    await expect(manuscript.locator('.dm-review-change').filter({ hasText: 'Promote this paragraph.' })).not.toHaveRole('heading')
  })
})

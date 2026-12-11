import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createReviewChange } from '../../src/reviewOperations'
import { setTrackChanges, showWritingTools } from './writing-tools'
import { selectRenderedTextWithMouse } from './rendered-selection'

async function expectManuscriptCaretIn(wording: Locator) {
  await expect(wording).toBeVisible()
  await expect.poll(() => wording.evaluate(element =>
    element.closest('.structured-editor-content') === document.activeElement
      && element.contains(document.getSelection()?.focusNode ?? null),
  )).toBe(true)
}


test('accepting a tracked edit in the example abstract leaves ordinary editable text and can be undone', async ({ page }) => {
  await page.goto('/demo')
  const abstract = page.locator('.ProseMirror p').filter({ hasText: 'Reproducing a published result' })
  await setTrackChanges(page)
  await selectRenderedTextWithMouse(page, abstract, 'authoring')
  await page.keyboard.type('simulated')
  const scroller = page.locator('.editor-area')
  const typingScroll = await scroller.evaluate(element => element.scrollTop)
  const card = page.locator('[data-review-balloon]').filter({ hasText: 'imulated' })
  await expect(card).toBeVisible()
  await expectManuscriptCaretIn(abstract.locator('.dm-review-wording[data-proposal-id]'))
  expect(Math.abs(await scroller.evaluate(element => element.scrollTop) - typingScroll)).toBeLessThan(5)
  await card.locator('.proposal-option').click()
  await card.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(abstract).toContainText('an simulated environment')
  await expect(abstract.locator('.dm-review-change, .dm-review-proposal, .dm-review-wording')).toHaveCount(0)
  await expect(card).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(card).toHaveCount(1)
  await expect(abstract).toContainText('authoring')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(card).toHaveCount(0)
  await expect(abstract).toContainText('an simulated environment')
})

test('choosing an accented input-method candidate after a pause records only the committed word', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'This test drives the Chromium input method.')
  await page.goto('/demo')
  const paragraph = page.locator('.ProseMirror p').filter({ hasText: 'Reproducing a published result' })
  await setTrackChanges(page)
  await selectRenderedTextWithMouse(page, paragraph, 'authoring')
  const ime = await context.newCDPSession(page)
  try {
    await ime.send('Input.imeSetComposition', { text: 'modele', selectionStart: 6, selectionEnd: 6 })
    // Choosing an accent can take longer than the ordinary tracked-typing debounce.
    await page.waitForTimeout(700)
    await ime.send('Input.insertText', { text: 'modélisé' })
    const wording = paragraph.locator('.dm-review-wording')
    await expect(wording).toHaveText('modélisé')
    await expectManuscriptCaretIn(wording)
    const card = page.locator('[data-review-balloon]').filter({ hasText: 'modélisé' })
    await expect(card).toHaveCount(1)
    await card.locator('.proposal-option').click()
    await card.getByRole('button', { name: 'Accept', exact: true }).click()
    await expect(paragraph).toContainText('an modélisé environment')
    await expect(paragraph.locator('.dm-review-wording')).toHaveCount(0)
  } finally {
    await ime.detach()
  }
})

test('capturing a tracked edit near the end keeps the paper in place and lets the next click move the caret', async ({ page }) => {
  await page.goto('/demo')
  const editor = page.getByRole('textbox', { name: 'Rendered manuscript editor', exact: true })
  const scroller = page.locator('.editor-area')
  const finalParagraph = editor.locator('p').filter({ hasText: 'It reports no independent evaluation' })
  const earlierParagraph = editor.locator('p').filter({ hasText: 'The demonstration uses aggregate results' })
  const figures = editor.locator('.structured-output-content > img')
  await expect(figures).toHaveCount(1)
  await expect.poll(() => figures.evaluateAll(images => images.every(image =>
    image instanceof HTMLImageElement && image.complete && image.naturalHeight > 0))).toBe(true)
  const unchangedBlocks = await editor.locator('.structured-heading-card, .structured-output-content > img').elementHandles()

  await setTrackChanges(page)
  await finalParagraph.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await selectRenderedTextWithMouse(page, finalParagraph, 'develops')
  const readScroll = () => scroller.evaluate(element => element.scrollTop)
  await page.keyboard.type('maintains the software for')
  const typingScroll = await readScroll()
  const wording = finalParagraph.locator('.dm-review-wording[data-proposal-id]')
  await expectManuscriptCaretIn(wording)
  await expect(wording).toHaveText('maintains the software for')
  // Let the DOM observer and scroll event complete the suggestion handoff.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  expect(Math.abs(await readScroll() - typingScroll)).toBeLessThan(30)

  await earlierParagraph.evaluate(element => element.scrollIntoView({ block: 'center' }))
  const earlierScroll = await readScroll()
  await earlierParagraph.click()
  const clickedHere = () => earlierParagraph.evaluate(paragraph => paragraph.contains(window.getSelection()?.focusNode ?? null))
  await expect.poll(clickedHere).toBe(true)
  expect(Math.abs(await readScroll() - earlierScroll)).toBeLessThan(12)
  for (const element of unchangedBlocks) expect(await element.evaluate(node => node.isConnected)).toBe(true)
})

test('typing among existing suggestions keeps the manuscript viewport stable through pauses', async ({ page }) => {
  let source = readFileSync(new URL('../../src/fixtures/projects/alpha-article/paper.qmd', import.meta.url), 'utf8')
  // Local manuscript files can have noncanonical blank lines far from this edit.
  source = source.replace('\n### Limitations', '\n\n\n\n### Limitations')
  const introduction = source.indexOf('We asked whether')
  for (const [index, [quote, proposal]] of [
    ['We asked', 'The study asked'],
    ['altered canopy', 'changed the development of the canopy'],
    ['structure', 'structure with transparent reporting'],
  ].entries()) {
    const start = source.indexOf(quote, introduction)
    source = createReviewChange(source, {
      changeId: `dm-change-intro-${index}`, anchorId: `dm-anchor-intro-${index}`, kind: 'replace',
      start, end: start + quote.length, proposal, author: { id: 'dm-test-reviewer', name: 'Test reviewer' },
    }).document.source
  }
  await page.setViewportSize({ width: 1200, height: 780 })
  await page.addInitScript(text => {
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    localStorage.setItem('draftmatter.structured-source.v1', text)
  }, source)
  await page.goto('/draft')
  await setTrackChanges(page)

  const paragraph = page.locator('.ProseMirror p').filter({ hasText: 'before final' })
  await paragraph.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await selectRenderedTextWithMouse(page, paragraph, 'biomass')
  const scroll = page.locator('.editor-area')
  // Record transient jumps as well as the final offset after suggestion capture.
  await scroll.evaluate(element => {
    element.setAttribute('data-test-scroll-min', String(element.scrollTop))
    element.setAttribute('data-test-scroll-max', String(element.scrollTop))
    element.addEventListener('scroll', () => {
      element.setAttribute('data-test-scroll-min', String(Math.min(Number(element.getAttribute('data-test-scroll-min')), element.scrollTop)))
      element.setAttribute('data-test-scroll-max', String(Math.max(Number(element.getAttribute('data-test-scroll-max')), element.scrollTop)))
    })
  })
  await page.keyboard.type('plant weight ')
  const wording = paragraph.locator('.dm-review-wording').filter({ hasText: 'plant weight' })
  await expectManuscriptCaretIn(wording)
  await page.keyboard.type('across repeated observations')
  const proposal = 'plant weight across repeated observations'
  await expect(wording).toHaveText(proposal)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).toContain(proposal)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).toContain('\n\n\n\n### Limitations')
  await expect(wording).toBeInViewport()
  expect(await scroll.evaluate(element => Number(element.getAttribute('data-test-scroll-max')) - Number(element.getAttribute('data-test-scroll-min')))).toBeLessThan(5)
})

test('the anonymous example supports editing and citations without reading, replacing or uploading a private draft', async ({ page, baseURL }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  const accountRequests: string[] = []
  const devSocketOrigin = baseURL?.replace(/^http/, 'ws')
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/') || url.pathname === '/config' || url.pathname.includes('/protocol/openid-connect/')) accountRequests.push(url.origin + url.pathname)
  })
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    // Vite's development-only hot-reload socket is not an account connection.
    if (url.origin === devSocketOrigin && url.pathname === '/' && url.searchParams.has('token')) return
    accountRequests.push(socket.url())
  })
  await page.goto('/')
  const privateDraft = '# A private paper that must survive the example\n\nNever publish this text.\n'
  await page.evaluate((privateDraft) => {
    localStorage.setItem('draftmatter.structured-source.v1', privateDraft)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    localStorage.setItem('draftmatter.user-settings.v1', 'private-profile-sentinel')
    sessionStorage.setItem('draftmatter.collaboration.oidc.v1', 'private-login-sentinel')
  }, privateDraft)
  await page.goto('/demo?code=attacker-code&state=attacker-state#dm-invite=attacker-secret&dm-service=https%3A%2F%2Funtrusted.example.test')
  const editor = page.getByRole('textbox', { name: 'Rendered manuscript editor', exact: true })
  await expect(page.getByRole('complementary', { name: 'Interactive example', exact: true })).toBeVisible()
  await expect(editor).toBeVisible({ timeout: 30_000 })
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(await page.evaluate(() => innerHeight))
  expect(await page.locator('.workspace').evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(await page.evaluate(() => innerHeight + 1))
  await expect(editor.getByRole('heading', { level: 1 })).toHaveText('DraftMatter: make science reproducible and inspectable')
  await expect(editor).not.toContainText('A private paper')
  expect(await page.evaluate(() => typeof indexedDB)).toBe('undefined')
  await expect(page.locator('.structured-output-image img')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Open online collaboration', exact: true })).toBeDisabled()
  const paragraph = editor.locator('p').filter({ hasText: 'Reproducing a published result' }).first()
  await paragraph.click()
  await page.keyboard.press('Home')
  await page.keyboard.type('Anonymous trial. ')
  await expect(editor).toContainText('Anonymous trial.')
  await showWritingTools(page)
  await page.getByRole('button', { name: 'Insert citation', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Insert citation', exact: true })
  await expect(picker).toBeVisible()
  const source = picker.locator('.source-result').first()
  await expect(source).toBeVisible()
  await source.click()
  await picker.getByRole('button', { name: /^Insert selected/ }).click()
  await expect(picker).toBeHidden()
  expect(accountRequests).toEqual([])
  expect(errors).toEqual([])
  await page.getByRole('link', { name: 'Reset example', exact: true }).click()
  await expect(editor).toBeVisible()
  await expect(editor).not.toContainText('Anonymous trial.')
  await page.getByRole('link', { name: 'Back to your papers', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your papers', exact: true })).toBeVisible()
  expect(await page.evaluate(() => ({
    source: localStorage.getItem('draftmatter.structured-source.v1'),
    profile: localStorage.getItem('draftmatter.user-settings.v1'),
    login: sessionStorage.getItem('draftmatter.collaboration.oidc.v1'),
  }))).toEqual({ source: privateDraft, profile: 'private-profile-sentinel', login: 'private-login-sentinel' })
  expect(accountRequests).toEqual([])
  expect(errors).toEqual([])
})

test('Enter after the introduction’s first paragraph works when it ends in a citation', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('draftmatter.structured-source.v1', '# Study\n\n## Introduction\n\nArchiving data supports reproducibility [@vines2014]\n\nThe next paragraph stays unchanged.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  const first = page.locator('.structured-editor-content > p').filter({ hasText: 'Archiving data supports reproducibility' })
  await setTrackChanges(page)
  await first.scrollIntoViewIfNeeded()
  await first.evaluate((paragraph) => {
    paragraph.closest<HTMLElement>('.structured-editor-content')!.focus({ preventScroll: true })
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    range.collapse(false)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
  })
  const scroller = page.locator('.editor-area')
  const before = await scroller.evaluate(area => area.scrollTop)
  await page.keyboard.press('Enter')
  const wording = first.locator('.dm-review-wording')
  await expectManuscriptCaretIn(wording)
  await page.keyboard.type('This follows the introductory citation.')
  await expect(wording).toHaveText('This follows the introductory citation.')
  await expect(wording).toBeInViewport()
  expect(Math.abs(await scroller.evaluate(area => area.scrollTop) - before)).toBeLessThan(160)
})

test('Enter at the end of the introduction starts an editable tracked paragraph', async ({ page }) => {
  const firstLine = 'Proposed text.'
  const nextLine = 'Second line.'
  const source = readFileSync(new URL('../../src/fixtures/projects/alpha-article/paper.qmd', import.meta.url), 'utf8')
    .replace('\n### Limitations', '\n\n\n\n### Limitations')
  const start = source.indexOf('repeated measurements')
  const annotated = createReviewChange(source, {
    start, end: start, kind: 'insert', proposal: 'many ',
    author: { id: 'author-existing', name: 'Existing reviewer' },
  }).document.source
  await page.addInitScript(text => {
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    localStorage.setItem('draftmatter.structured-source.v1', text)
  }, annotated)
  await page.goto('/draft')
  const first = page.locator('.structured-editor-content > p').filter({ hasText: 'Drought phenotyping is a useful demonstration' })
  const second = page.locator('.structured-editor-content > p').filter({ hasText: 'We asked whether a synthetic' })
  await setTrackChanges(page)
  await selectRenderedTextWithMouse(page, first, 'a single runtime.')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  const wording = first.locator('.dm-review-wording.dm-review-paragraph')
  await expectManuscriptCaretIn(wording)
  await page.keyboard.type(firstLine)
  await expect(wording).toHaveText(firstLine)
  const lastOriginalWord = await renderedGlyph(first, 'a single runtime.', true)
  const firstProposedWord = await renderedGlyph(wording, firstLine)
  expect(firstProposedWord.y - lastOriginalWord.y).toBeGreaterThan(10)
  await page.keyboard.press('Enter')
  await expect(wording.locator('br:not(.ProseMirror-trailingBreak)')).toHaveCount(1)
  await page.keyboard.type(nextLine)
  await expect(wording).toContainText(nextLine)
  const scroller = page.locator('.editor-area')
  const scrollBeforeUndo = await scroller.evaluate(element => element.scrollTop)
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+y')
  await expectManuscriptCaretIn(wording)
  await expect(wording).toContainText(nextLine)
  expect(Math.abs(await scroller.evaluate(element => element.scrollTop) - scrollBeforeUndo)).toBeLessThan(30)
  await expect(second).toContainText('We asked whether')
  const note = page.locator('[data-review-balloon]').filter({ hasText: firstLine })
  await expect(note).toBeVisible()
  await note.locator('.proposal-option').click()
  await note.getByRole('button', { name: 'Accept', exact: true }).click()
  const accepted = page.locator('.structured-editor-content > p').filter({ hasText: firstLine })
  await expect(accepted).toContainText(nextLine)
  await expect(accepted.locator('br')).toHaveCount(1)
  await expect(second).toContainText('We asked whether')
})

async function renderedGlyph(target: Locator, text: string, last = false) {
  return target.evaluate((element, query) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      const start = node.data.indexOf(query.text)
      if (start < 0) continue
      const offset = start + (query.last ? query.text.length - 1 : 0)
      const range = document.createRange()
      range.setStart(node, offset)
      range.setEnd(node, offset + 1)
      const { left, right, y, height } = range.getBoundingClientRect()
      return { x: query.last ? right - 0.5 : left + 0.5, y: y + height / 2 }
    }
    throw new Error('Missing visible text: ' + query.text)
  }, { text, last })
}

for (const decision of ['Accept', 'Reject'] as const) {
  test(`Backspace before When joins three nonempty suggested lines to the original paragraph, then ${decision.toLowerCase()} the join`, async ({ page }) => {
    await page.goto('/demo')
    await setTrackChanges(page)
    const paragraphs = page.locator('.structured-editor-content > p')
    const previous = paragraphs.filter({ hasText: 'Scientific articles are intended to remain accessible' })
    const following = paragraphs.filter({ hasText: 'they needed clarification on exclusions' })
    const wording = previous.locator('.dm-review-wording')
    await selectRenderedTextWithMouse(page, previous, 'interpret differences between studies.')
    await page.keyboard.press('ArrowRight')
    for (const line of ['First line', 'Second line', 'Third line']) {
      await page.keyboard.press('Enter')
      await page.keyboard.type(line)
    }
    await expect(wording).toHaveText('First lineSecond lineThird line')
    await expect(wording.locator('br')).toHaveCount(2)
    const changeId = await wording.getAttribute('data-proposal-id')

    // Click the leading half of the W. Entering the suggestion or clicking a
    // trailing blank line exercises a different Backspace command.
    await following.scrollIntoViewIfNeeded()
    const w = await renderedGlyph(following, 'When')
    await page.mouse.click(w.x, w.y)
    await expect.poll(() => following.evaluate(p => {
      const selection = getSelection()
      return selection?.isCollapsed && p.contains(selection.focusNode)
        && selection.focusOffset === 0 && selection.focusNode?.textContent?.startsWith('When')
    })).toBe(true)
    await page.keyboard.press('Backspace')
    const boundary = page.locator('[data-review-balloon]').filter({ hasText: 'Paragraph break' })
    await expect(boundary).toHaveCount(1)
    await expect.poll(async () => {
      const last = await renderedGlyph(wording, 'Third line', true)
      const first = await renderedGlyph(following, 'When')
      return Math.abs(first.y - last.y)
    }).toBeLessThan(3)
    // The pending join still has two paragraphs in the editor model. Its
    // single visible line must have just one manuscript line number.
    const lineNumbers = page.locator('.manuscript-line-gutter > span')
    await expect.poll(async () => {
      const { y } = await renderedGlyph(following, 'When')
      return lineNumbers.evaluateAll((markers, row) => markers.filter(marker => {
        const { top, height } = marker.getBoundingClientRect()
        return Math.abs(top + height / 2 - row) < 3
      }).length, y)
    }).toBe(1)

    await page.keyboard.press('Backspace')
    await expect(wording).toHaveText('First lineSecond lineThird lin')
    await expectManuscriptCaretIn(wording)
    await page.keyboard.press('ControlOrMeta+z')
    await expect(wording).toHaveText('First lineSecond lineThird line')
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(wording).toHaveText('First lineSecond lineThird lin')
    await expect(following).toContainText('When')

    await boundary.locator('.proposal-option').click()
    await boundary.getByRole('button', { name: decision, exact: true }).click()
    await expect(boundary).toHaveCount(0)
    const insertion = page.locator(`[data-review-balloon="${changeId}"]`)
    await insertion.locator('.proposal-option').click()
    await insertion.getByRole('button', { name: 'Accept', exact: true }).click()
    await expect(insertion).toHaveCount(0)

    const viewSource = page.locator('.panel-footer').getByRole('button', { name: 'View source', exact: true })
    if (!await viewSource.isVisible()) {
      await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Outline', exact: true }).click()
    }
    await viewSource.click()
    const source = page.getByRole('dialog', { name: 'Portable source inspector' }).locator('pre')
    await expect.poll(() => source.textContent()).toContain(decision === 'Accept'
      ? 'Third linWhen' : 'Third lin\n\nWhen')
  })
}

async function joinSuggestedIntroLines(page: Page) {
  await page.goto('/demo')
  await setTrackChanges(page)
  const paragraphs = page.locator('.structured-editor-content > p')
  const previous = paragraphs.filter({ hasText: 'Scientific articles are intended to remain accessible' })
  const following = paragraphs.filter({ hasText: 'they needed clarification on exclusions' })
  const wording = previous.locator('.dm-review-wording')
  await selectRenderedTextWithMouse(page, previous, 'interpret differences between studies.')
  await page.keyboard.press('ArrowRight')
  for (const line of ['Uno', 'Two', 'End']) {
    await page.keyboard.press('Enter')
    await page.keyboard.type(line)
  }
  await expect(wording).toHaveText('UnoTwoEnd')
  const clickBeforeW = async () => {
    await following.scrollIntoViewIfNeeded()
    const glyph = await renderedGlyph(following, 'When')
    await page.mouse.click(glyph.x, glyph.y)
  }
  // The caret must really be just before W, including when a margin card has
  // just appeared after the final keystroke.
  await expect(async () => {
    await clickBeforeW()
    expect(await following.evaluate(p => {
      const selection = getSelection()
      return selection?.isCollapsed && p.contains(selection.focusNode)
        && selection.focusOffset === 0 && selection.focusNode?.textContent?.startsWith('When')
    })).toBe(true)
  }).toPass({ timeout: 4000 })
  const originalFollowing = await following.innerText()
  await page.keyboard.press('Backspace')
  return { previous, following, wording, clickBeforeW, originalFollowing }
}

for (const finish of ['last suggested letter', 'start of the following paragraph'] as const) {
  test(`deleting all three suggested lines through the ${finish} leaves ordinary prose and no point suggestion`, async ({ page }) => {
    const { previous, following, wording, originalFollowing } = await joinSuggestedIntroLines(page)
    await page.keyboard.press('Enter')
    const changeId = await wording.getAttribute('data-proposal-id')
    const card = page.locator(`[data-review-balloon="${changeId}"]`)
    await expect(wording).toHaveText('UnoTwoEnd')
    await wording.scrollIntoViewIfNeeded()
    const from = await renderedGlyph(wording, 'Uno')
    const to = finish === 'last suggested letter'
      ? await renderedGlyph(wording, 'End', true)
      : await renderedGlyph(following, 'When')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 10 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => getSelection()?.toString().replace(/\s/g, ''))).toBe('UnoTwoEnd')
    await page.keyboard.press('Backspace')
    await expect(card).toHaveCount(0)
    await expect(previous.locator('.dm-review-wording, .dm-review-point')).toHaveCount(0)
    await expect(following.locator('.dm-review-point')).toHaveCount(0)
    await expect(following).toHaveText(originalFollowing)
    await expect(previous.locator('xpath=following-sibling::p[1]')).toHaveText(originalFollowing)
    await expect(page.locator('[data-review-balloon]').filter({ hasText: 'Paragraph break' })).toHaveCount(0)
    await expectManuscriptCaretIn(previous)
    await page.keyboard.press('ControlOrMeta+z')
    await expect(wording).toHaveText('UnoTwoEnd')
    await expect(following).toHaveText(originalFollowing)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expect(card).toHaveCount(0)
  })
}

for (const returnToJoin of ['immediately', 'after clicking the W again', 'after moving right and left'] as const) {
  test(`Enter at a tracked paragraph join restores one break ${returnToJoin} and keeps subsequent edits in the introduction`, async ({ page }) => {
    const { previous, following, wording, clickBeforeW, originalFollowing } = await joinSuggestedIntroLines(page)
    if (returnToJoin === 'after clicking the W again') await clickBeforeW()
    if (returnToJoin === 'after moving right and left') {
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowLeft')
    }
    await page.keyboard.press('Enter')
    await page.keyboard.type('XYZ')
    await expect(following).toHaveText('XYZ' + originalFollowing)
    await expectManuscriptCaretIn(following)
    // Splitting the line again restores the two original blocks (and three
    // suggested lines). A fresh empty block here leaves a visible extra gap.
    await expect(previous.locator('xpath=following-sibling::p[1]')).toHaveText('XYZ' + originalFollowing)
    await expect(wording.locator('br')).toHaveCount(2)
    await expect(page.locator('[data-review-balloon]').filter({ hasText: 'Paragraph break' })).toHaveCount(0)

    for (const prefix of ['XY', 'X', '']) {
      await page.keyboard.press('Backspace')
      await expect(following).toHaveText(prefix + originalFollowing)
      await expectManuscriptCaretIn(following)
    }
    await page.keyboard.press('Backspace')
    await expect.poll(async () => Math.abs(
      (await renderedGlyph(wording, 'End', true)).y - (await renderedGlyph(following, 'When')).y,
    )).toBeLessThan(3)
    for (const remaining of ['Uno\nTwo\nEn', 'Uno\nTwo\nE', 'Uno\nTwo\n', 'Uno\nTwo', 'Uno\nTw', 'Uno\nT', 'Uno\n', 'Uno', 'Un', 'U']) {
      await page.keyboard.press('Backspace')
      await expect.poll(() => wording.evaluate(span => Array.from(span.childNodes, node => {
        if (node instanceof Element && node.classList.contains('ProseMirror-trailingBreak')) return ''
        return node.nodeName === 'BR' ? '\n' : node.textContent
      }).join(''))).toBe(remaining)
      await expectManuscriptCaretIn(previous)
    }
    await page.keyboard.press('Backspace')
    await expect.poll(async () => (await wording.allTextContents()).join('')).toBe('')
    await expectManuscriptCaretIn(previous)
    await expect(following).toHaveText(originalFollowing)
    await page.keyboard.type('Q')
    await expect(previous.locator('.dm-review-wording')).toContainText('Q')
    await expectManuscriptCaretIn(previous)
    // Remove the replacement and then the original proposed Enter as well.
    // The existing paragraph break remains the only pending deletion.
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect(wording).toHaveCount(0)
    await expect.poll(async () => Math.abs(
      (await renderedGlyph(previous, 'interpret differences between studies.', true)).y - (await renderedGlyph(following, 'When')).y,
    )).toBeLessThan(3)
    await expect(following).toHaveText(originalFollowing)
  })
}

test('one arrow crosses a character at a tracked join between a suggestion and ordinary text', async ({ page }) => {
  const { previous, following, wording } = await joinSuggestedIntroLines(page)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('!')
  await expect(wording).toHaveText('UnoTwoEn!d')
  await expectManuscriptCaretIn(previous)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('?')
  await expect(following).toContainText('W?hen')
  await expectManuscriptCaretIn(following)
})

test('types at the joined W and keeps deleting there after the typing pause', async ({ page }) => {
  const { previous, following } = await joinSuggestedIntroLines(page)
  const seam = async () => (await previous.textContent())! + await following.textContent()
  await page.keyboard.type('XYZ')
  await expect.poll(seam).toContain('EndXYZWhen')
  await expect(page.locator('.dm-review-pending')).toHaveCount(0)
  for (const remaining of ['EndXY', 'EndX', 'End', 'En']) {
    await page.keyboard.press('Backspace')
    await expect.poll(seam).toContain(remaining + 'When')
  }
  await page.keyboard.type('!')
  await expect.poll(seam).toContain('En!When')
  await expect(page.getByText(/captured as one portable suggestion/i)).toHaveCount(0)
})

test('Backspace on a clicked blank line returns to the preceding line of the same suggestion', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('draftmatter.structured-source.v1', '# Study\n\nThe paragraph before the suggestion.\n\nThe paragraph after the suggestion.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  const paragraph = page.locator('.structured-editor-content > p').filter({ hasText: 'The paragraph before the suggestion.' })
  await setTrackChanges(page)
  await selectRenderedTextWithMouse(page, paragraph, 'The paragraph before the suggestion.')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  const wording = paragraph.locator('.dm-review-wording.dm-review-paragraph')
  const paragraphFiller = paragraph.locator(':scope > br.ProseMirror-trailingBreak')
  for (const line of ['Proposed first line.', 'Proposed second line.', 'Proposed third line.']) {
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }
  const clickBlankLine = async () => {
    await expect(wording.locator('br.ProseMirror-trailingBreak')).toHaveCount(1)
    await wording.scrollIntoViewIfNeeded()
    const blank = await wording.locator('br.ProseMirror-trailingBreak').evaluate((element) => {
      const line = element.getBoundingClientRect()
      return { x: line.x + 5, y: line.y + line.height / 2 }
    })
    await page.mouse.click(blank.x, blank.y)
    await expect.poll(() => paragraph.evaluate((element) => {
      const caret = getSelection()
      return caret?.isCollapsed && element.contains(caret.focusNode)
    })).toBe(true)
  }
  const originalWording = 'Proposed first line.Proposed second line.Proposed third line.'
  const changes = () => page.evaluate(() => (localStorage.getItem('draftmatter.structured-source.v1')?.match(/\.dm-change\b/g) ?? []).length)
  await expect.poll(changes).toBe(1)
  await clickBlankLine()
  await page.keyboard.press('Backspace')
  await expectManuscriptCaretIn(wording)
  await expect(wording.locator('br')).toHaveCount(2)
  await expect(wording).toHaveText(originalWording)
  // The host paragraph also has a ProseMirror filler. It must not appear
  // as another empty line after the last visible line of the suggestion.
  await expect(paragraphFiller).toHaveCSS('display', 'none')

  await page.keyboard.press('Enter')
  await clickBlankLine()
  await page.keyboard.type('Test')
  await expect(wording).toHaveText(originalWording + 'Test')
  for (const _ of 'Test') await page.keyboard.press('Backspace')
  await expect(wording).toHaveText(originalWording)
  await page.keyboard.press('Backspace')
  await expectManuscriptCaretIn(wording)
  await expect(wording.locator('br')).toHaveCount(2)
  await expect.poll(changes).toBe(1)
  await expect(page.getByRole('button', { name: 'Open point suggestion', exact: true })).toHaveCount(0)
  await expect(page.locator('.structured-editor-content > p').last()).toHaveText('The paragraph after the suggestion.')
})

for (const timing of ['immediately', 'after the suggestion is saved'] as const) {
  test(`continues an end-of-paragraph suggestion on the next line ${timing}`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('draftmatter.structured-source.v1', '# Study\n\nThe experiment ends here.\n\nThe following paragraph is unchanged.\n')
      localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    })
    await page.goto('/draft')
    const paragraph = page.locator('.structured-editor-content > p').filter({ hasText: 'The experiment ends here.' })
    const following = page.locator('.structured-editor-content > p').last()
    const wording = paragraph.locator('.dm-review-wording')
    await setTrackChanges(page)
    await selectRenderedTextWithMouse(page, paragraph, 'ends here.')
    await page.keyboard.press('ArrowRight')
    const lineHeight = await paragraph.evaluate(element => parseFloat(getComputedStyle(element).lineHeight))
    await page.keyboard.insertText(' Yes please')
    if (timing !== 'immediately') await expect(wording).toHaveText('Yes please')
    await page.keyboard.press('Enter')
    await expectManuscriptCaretIn(wording)
    await expect(wording.locator('br:not(.ProseMirror-trailingBreak)')).toHaveCount(1)
    await expect(paragraph.locator(':scope > br.ProseMirror-trailingBreak')).toHaveCSS('display', 'none')
    const id = await wording.getAttribute('data-proposal-id')
    const blank = await wording.locator('br.ProseMirror-trailingBreak').evaluate(element => {
      const { x, y, height } = element.getBoundingClientRect()
      return { x: x + 3, y: y + height / 2 }
    })
    await page.mouse.click(blank.x, blank.y)
    await page.keyboard.press('Backspace')
    await expectManuscriptCaretIn(wording)
    await expect(wording.locator('br')).toHaveCount(0)
    await expect(wording).toHaveText('Yes please')

    await page.keyboard.press('Enter')
    await page.keyboard.insertText("No way I'm not sure")
    await expect(wording).toHaveAttribute('data-proposal-id', id!)
    await expect(page.locator('.dm-review-wording')).toHaveCount(1)
    await expect.poll(async () => Math.round((await paragraph.boundingBox())!.height / lineHeight)).toBe(2)
    await expect(wording).toContainText("No way I'm not sure")
    await expect(following).toHaveText('The following paragraph is unchanged.')

    const nextLineStart = await wording.evaluate(element => {
      const range = document.createRange()
      range.setStart(element.lastChild!, 0)
      range.collapse(true)
      const { x, y, height } = range.getBoundingClientRect()
      return { x: x + 1, y: y + height / 2 }
    })
    await page.mouse.click(nextLineStart.x, nextLineStart.y)
    await page.keyboard.press('Backspace')
    await expect(wording.locator('br')).toHaveCount(0)
    await expect(wording).toHaveText("Yes pleaseNo way I'm not sure")
    await page.keyboard.press('Enter')
    await expect(wording.locator('br')).toHaveCount(1)

    const decision = timing === 'immediately' ? 'Accept' : 'Reject'
    const card = page.locator(`[data-review-balloon="${id}"]`)
    await card.locator('.proposal-option').click()
    await card.getByRole('button', { name: decision, exact: true }).click()
    await expect(wording).toHaveCount(0)
    await expect(paragraph.locator('br')).toHaveCount(decision === 'Accept' ? 1 : 0)
    await expect(paragraph).toHaveText(decision === 'Accept'
      ? "The experiment ends here. Yes pleaseNo way I'm not sure" : 'The experiment ends here.')
    await expect(following).toHaveText('The following paragraph is unchanged.')
  })
}

test('keeps a tracked paragraph break inserted before existing text', async ({ page }) => {
  await page.goto('/demo')
  await setTrackChanges(page)
  const paragraph = page.locator('.ProseMirror p').filter({ hasText: /^When Hardwicke/ })
  await selectRenderedTextWithMouse(page, paragraph, 'When')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  const breakWording = paragraph.locator('.dm-review-paragraph')
  await expect(breakWording).toBeVisible()
  await expect(breakWording).toHaveText('')
  await expectManuscriptCaretIn(paragraph)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(breakWording).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(breakWording).toBeVisible()
})

test('hides the empty line above an existing suggestion saved at the start of the next paragraph', async ({ page }) => {
  const source = '# Study\n\nThe experiment ends here.\n\nThe following paragraph is unchanged.\n'
  const author = { id: 'dm-local-author', name: 'Local author' }
  const atEnd = source.indexOf('\n\nThe following')
  const first = createReviewChange(source, { start: atEnd, end: atEnd, kind: 'insert', proposal: ' Yes please', author })
  const atStart = first.document.source.indexOf('The following')
  const second = createReviewChange(first.document.source, {
    start: atStart, end: atStart, kind: 'insert', proposal: "\n\nNo way I'm not sure", author,
  })
  await page.addInitScript(source => {
    localStorage.setItem('draftmatter.structured-source.v1', source)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, second.document.source)
  await page.goto('/draft')
  const paragraph = page.locator('.structured-editor-content > p').last()
  const wording = paragraph.locator('.dm-review-wording')
  await expect(wording).toHaveText("No way I'm not sure")
  await expect(paragraph.locator('img.ProseMirror-separator')).toHaveCSS('display', 'none')
  expect(await wording.evaluate(element => {
    const paragraph = element.parentElement!
    return (element.getBoundingClientRect().top - paragraph.getBoundingClientRect().top) / parseFloat(getComputedStyle(paragraph).lineHeight)
  })).toBeLessThan(1)
  await expect(paragraph).toContainText('The following paragraph is unchanged.')
})

test('a narrow manuscript keeps comments closed until its margin bubble is toggled', async ({ page }) => {
  await page.setViewportSize({ width: 654, height: 780 })
  await page.goto('/demo')
  const rail = page.getByLabel('Manuscript comments', { exact: true })
  const marker = page.locator('.dm-review-margin-marker').first()
  await expect(marker).toBeAttached()
  await expect(rail).toBeHidden()
  await marker.click()
  await expect(rail).toBeVisible()
  await expect(marker).toHaveAttribute('aria-pressed', 'true')
  await marker.click()
  await expect(rail).toBeHidden()
  await page.setViewportSize({ width: 1400, height: 800 })
  await expect(rail).toBeVisible()
  await page.setViewportSize({ width: 654, height: 780 })
  await expect(rail).toBeHidden()
})

test('a margin bubble brings a displaced discussion back to its sentence', async ({ page }) => {
  await page.goto('/demo')
  const marker = page.locator('.dm-review-margin-marker').last()
  await expect(async () => { await marker.scrollIntoViewIfNeeded() }).toPass()
  const anchor = await marker.getAttribute('data-review-anchor')
  const thread = page.locator(`.portable-comment-bubble[data-review-balloon-anchor="${anchor}"]`).first()
  // The reader has scrolled the discussion margin independently of the paper.
  await expect(async () => {
    await page.locator('.review-scroll').evaluate(rail => { rail.scrollTop = 0 })
    await expect(thread).not.toBeInViewport({ timeout: 500 })
  }).toPass({ timeout: 5000 })
  await expect(thread).not.toBeInViewport()
  await marker.click()
  await expect(thread).toBeInViewport()
  await expect(marker).toBeInViewport()
  await page.setViewportSize({ width: 1400, height: 900 })
  await expect(thread).toBeInViewport()
  await expect(thread).toHaveAttribute('aria-current', 'true')
  await expect(thread).toHaveCSS('background-color', 'rgb(237, 245, 240)')
  await thread.locator('.comment-author').first().click()
  await expect(thread).toHaveAttribute('aria-current', 'true')
  await page.locator('.structured-editor-content h1').first().click()
  await expect(thread).not.toHaveAttribute('aria-current', 'true')
  await expect(page.getByLabel('Manuscript comments', { exact: true })).toBeVisible()
})

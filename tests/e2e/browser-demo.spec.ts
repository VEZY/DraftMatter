import { expect, test, type Locator } from '@playwright/test'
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
  const abstract = page.locator('.ProseMirror p').filter({ hasText: 'We created a complete' })
  await setTrackChanges(page)
  await selectRenderedTextWithMouse(page, abstract, 'synthetic')
  await page.keyboard.type('simulated')
  const scroller = page.locator('.editor-area')
  const typingScroll = await scroller.evaluate(element => element.scrollTop)
  const card = page.locator('[data-review-balloon]').filter({ hasText: 'imulated' })
  await expect(card).toBeVisible()
  await expectManuscriptCaretIn(abstract.locator('.dm-review-wording[data-proposal-id]'))
  expect(Math.abs(await scroller.evaluate(element => element.scrollTop) - typingScroll)).toBeLessThan(5)
  await card.locator('.proposal-option').click()
  await card.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(abstract).toContainText('a complete, simulated drought-phenotyping study')
  await expect(abstract.locator('.dm-review-change, .dm-review-proposal, .dm-review-wording')).toHaveCount(0)
  await expect(card).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(card).toHaveCount(1)
  await expect(abstract).toContainText('synthetic')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(card).toHaveCount(0)
  await expect(abstract).toContainText('a complete, simulated drought-phenotyping study')
})

test('choosing an accented input-method candidate after a pause records only the committed word', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'This test drives the Chromium input method.')
  await page.goto('/demo')
  const paragraph = page.locator('.ProseMirror p').filter({ hasText: 'We created a complete' })
  await setTrackChanges(page)
  await selectRenderedTextWithMouse(page, paragraph, 'synthetic')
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
    await expect(paragraph).toContainText('a complete, modélisé drought-phenotyping study')
    await expect(paragraph.locator('.dm-review-wording')).toHaveCount(0)
  } finally {
    await ime.detach()
  }
})

test('capturing a tracked edit near the end keeps the paper in place and lets the next click move the caret', async ({ page }) => {
  await page.goto('/demo')
  const editor = page.getByRole('textbox', { name: 'Rendered manuscript editor', exact: true })
  const scroller = page.locator('.editor-area')
  const finalParagraph = editor.locator('p').filter({ hasText: 'The complete source, review records' })
  const earlierParagraph = editor.locator('p').filter({ hasText: 'This example uses aggregate synthetic data' })
  const figures = editor.locator('.structured-output-content > img')
  await expect(figures).toHaveCount(3)
  await expect.poll(() => figures.evaluateAll(images => images.every(image =>
    image instanceof HTMLImageElement && image.complete && image.naturalHeight > 0))).toBe(true)
  const unchangedBlocks = await editor.locator('.structured-heading-card, .structured-output-content > img').elementHandles()

  await setTrackChanges(page)
  await finalParagraph.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await selectRenderedTextWithMouse(page, finalParagraph, 'review records')
  const readScroll = () => scroller.evaluate(element => element.scrollTop)
  await page.keyboard.type('documentary trail')
  const typingScroll = await readScroll()
  const wording = finalParagraph.locator('.dm-review-wording[data-proposal-id]')
  await expectManuscriptCaretIn(wording)
  await expect(wording).toHaveText('documentary trail')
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
  await expect(editor.getByRole('heading', { level: 1 })).toHaveText('A reproducible cross-language analysis of synthetic canopy drought responses')
  await expect(editor).not.toContainText('A private paper')
  expect(await page.evaluate(() => typeof indexedDB)).toBe('undefined')
  await expect(page.locator('.structured-output-image img')).toHaveCount(3)
  await expect(page.getByRole('button', { name: 'Open online collaboration', exact: true })).toBeDisabled()
  const paragraph = editor.locator('p').filter({ hasText: 'drought' }).first()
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
  await page.goto('/demo')
  const first = page.locator('.structured-editor-content > p').filter({ hasText: 'Research articles often separate' })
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
  await expect(first.locator('.dm-review-paragraph')).toHaveCSS('display', 'block')
  await page.keyboard.type(firstLine)
  await expect(wording).toHaveText(firstLine)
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

import { expect, test, type Locator, type Page } from '@playwright/test'
import { selectRenderedTextWithMouse } from './rendered-selection'
import { startSharedManuscript } from './shared-manuscript'

const figureMarkdown = '![Canopy response](figures/generated/fig-canopy.svg)'

async function openDraft(page: Page, source: string) {
  await page.addInitScript(text => {
    localStorage.setItem('draftmatter.structured-source.v1', text)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, source)
  await page.goto('/draft')
}

const prose = (paragraph: Locator) => paragraph.evaluate(element => [...element.childNodes].map(node =>
  node instanceof Text ? node.data : (node as Element).querySelector?.('.structured-cross-reference-link')?.textContent ?? '',
).join(''))

test('inserts a reference at the visible caret and undoes the new reference and its assigned label together', async ({ page }) => {
  await openDraft(page, `# Study\n\nSee this result.\n\n${figureMarkdown}\n`)
  const paragraph = page.locator('.structured-editor-content p').filter({ hasText: 'this result.' })
  const figure = page.locator('.structured-figure-media')
  const trigger = figure.getByRole('button', { name: 'Reference Figure 1' })
  await trigger.scrollIntoViewIfNeeded()
  await paragraph.evaluate(element => {
    element.closest<HTMLElement>('.structured-editor-content')!.focus({ preventScroll: true })
    document.getSelection()!.collapse(element.firstChild!, 3)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await trigger.click()
  await page.getByRole('button', { name: 'Insert in text' }).click()
  const reference = paragraph.getByRole('link', { name: 'Figure 1' })
  await expect(reference).toHaveAttribute('href', '#fig-canopy-response')
  await expect.poll(() => prose(paragraph)).toBe('See Figure 1 this result.')
  await expect(page.getByRole('textbox', { name: 'Rendered manuscript editor' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(paragraph).toHaveText('See this result.')
  await expect(figure).not.toHaveAttribute('id')
})

test('places a reference deliberately after scrolling away and can cancel the placement', async ({ page }) => {
  const spacer = Array.from({ length: 26 }, (_, index) => `Additional paragraph ${index + 1}.`).join('\n\n')
  await openDraft(page, `# Study\n\nChoose a place here.\n\n${spacer}\n\n${figureMarkdown}{#fig-canopy}\n`)
  const paragraph = page.locator('.structured-editor-content p').filter({ hasText: 'Choose a place here.' })
  await selectRenderedTextWithMouse(page, paragraph, 'here.')
  await page.keyboard.press('ArrowRight')
  const trigger = page.getByRole('button', { name: 'Reference Figure 1' })
  await trigger.click()
  await page.getByRole('button', { name: 'Insert in text' }).click()
  await expect(page.getByText('Place the reference in your text.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(paragraph).toHaveText('Choose a place here.')

  await trigger.click()
  await page.getByRole('button', { name: 'Insert in text' }).click()
  await paragraph.scrollIntoViewIfNeeded()
  const atEnd = await paragraph.evaluate(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const rect = range.getBoundingClientRect()
    return { x: rect.right + 4, y: (rect.top + rect.bottom) / 2 }
  })
  await page.mouse.click(atEnd.x, atEnd.y)
  await expect.poll(() => prose(paragraph)).toBe('Choose a place here. Figure 1')
  await expect(page.getByText('Place the reference in your text.')).toBeHidden()
})

test('finds multiple figure references by section and returns to the figure', async ({ page }) => {
  await openDraft(page, `# Study\n\n## Introduction\n\nSee @fig-canopy for our measurements.\n\n## Discussion\n\nCompare @fig-canopy with the model.\n\n${figureMarkdown}{#fig-canopy}\n`)
  const reference = page.getByRole('button', { name: 'Reference Figure 1' })
  await reference.click()
  await page.getByRole('button', { name: 'Find in text (2)' }).click()
  const menu = page.getByRole('dialog', { name: 'Figure 1 reference actions' })
  await expect(menu.getByRole('button', { name: /Introduction.*See Figure 1 for our measurements/ })).toBeVisible()
  await menu.getByRole('button', { name: /Discussion.*Compare Figure 1 with the model/ }).click()
  const result = page.locator('.structured-editor-content p').filter({ hasText: 'Compare' }).getByRole('link', { name: 'Figure 1' })
  await expect(result).toBeFocused()
  await expect(result.locator('..')).toHaveClass(/semantic-navigation-target/)
  await page.getByRole('button', { name: 'Back to Figure 1' }).click()
  await expect(reference).toBeFocused()
})

test('shows generated figure code only inside Source with one execution message in the example', async ({ page }) => {
  await page.goto('/demo')
  const figure = page.locator('.structured-output-image').filter({ has: page.getByRole('button', { name: 'Reference Figure 1' }) })
  await expect(figure.getByRole('button', { name: 'Reference Figure 1' })).toBeVisible()
  const row = figure.locator('.structured-output-header')
  await expect(row.getByRole('button')).toHaveText(['Reference', 'Edit'])
  await expect(row).not.toContainText('Figure 1')
  await expect(figure.locator('figcaption')).toContainText('Figure 1.')
  const referenceBox = (await row.getByRole('button').first().boundingBox())!
  const editBox = (await row.getByRole('button').last().boundingBox())!
  const rowBox = (await row.boundingBox())!
  const imageBox = (await figure.getByRole('img').boundingBox())!
  expect(rowBox.x + rowBox.width - editBox.x - editBox.width).toBeLessThan(20)
  expect(referenceBox.x).toBeGreaterThan(rowBox.x + rowBox.width / 2)
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(imageBox.y + 1)
  await expect(figure.locator('.output-source-editor .cm-editor')).toHaveCount(0)
  await figure.getByRole('button', { name: 'Edit Figure 1' }).click()
  await expect(figure.getByRole('textbox', { name: 'Generated output caption' })).toBeVisible()
  const source = figure.locator('details').filter({ hasText: 'Source · Generated in R' })
  await expect(source).not.toHaveAttribute('open')
  await source.locator('summary').click()
  await expect(source.locator('.cm-content')).toBeVisible()
  await expect(figure.locator('.managed-source-note')).toHaveCount(0)
  await expect(source.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')
  await expect(source.locator('summary').getByText('Open in the desktop app to update the result.', { exact: true })).toHaveCount(1)
  await expect(source.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Execution unavailable.*reproducible figure/ })).toHaveCount(0)
})

test('shares code edited in a figure inspector while preserving the retained figure and reader access', async ({ browser, baseURL }) => {
  const source = '# Study\n\n~~~r {#cell-figure .execute output="figure" reference="fig-canopy"}\nplot(1:3)\n~~~\n\n'
    + `<!-- dm-output:start cell="cell-figure" run="sha256:fixture" -->\n${figureMarkdown}{#fig-canopy}\n: Original caption.\n<!-- dm-output:end -->\n`
  const shared = await startSharedManuscript(browser, baseURL!, source)
  try {
    const editor = await shared.open('editor')
    const reader = await shared.open('viewer')
    await editor.getByRole('button', { name: 'Edit Figure 1' }).click()
    await reader.getByRole('button', { name: 'Details for Figure 1' }).click()
    for (const page of [editor, reader]) await page.locator('.structured-output-image summary').click()
    const code = editor.locator('.output-source-editor .cm-content')
    const readerCode = reader.locator('.output-source-editor .cm-content')
    await expect(readerCode).toHaveAttribute('contenteditable', 'false')
    await expect(code).toHaveAttribute('contenteditable', 'true')
    await editor.bringToFront()
    await code.press('ControlOrMeta+a')
    await editor.keyboard.insertText('plot(1:4)')
    await expect(readerCode).toHaveText('plot(1:4)')
    await expect(reader.locator('.structured-output-image figcaption')).toHaveText('Figure 1. Original caption.')
    await expect(editor.locator('.output-source-editor').getByRole('button', { name: 'Run', exact: true })).toHaveCount(0)
  } finally {
    await shared.close()
  }
})

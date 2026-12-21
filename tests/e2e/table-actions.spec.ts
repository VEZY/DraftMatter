import { expect, test } from '@playwright/test'
import { startSharedManuscript } from './shared-manuscript'

const tableRows = '| Treatment | Mean |\n| --- | ---: |\n| Control | 12 |'

test('references a handwritten table and returns from its citation', async ({ page }) => {
  const source = `# Results\n\nSee the results.\n\n${tableRows}\n: Treatment means.\n`
  await page.addInitScript(text => {
    localStorage.setItem('draftmatter.structured-source.v1', text)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, source)
  await page.goto('/draft')

  const paragraph = page.locator('.structured-editor-content p').filter({ hasText: 'See the results.' })
  const table = page.locator('.structured-table-card')
  const trigger = table.getByRole('button', { name: 'Reference Table 1' })
  await expect(table.locator('.structured-table-header').getByRole('button')).toHaveText(['Reference', 'Edit'])
  await trigger.click()
  await page.getByRole('button', { name: 'Insert in text' }).click()
  await expect(page.getByText('Place the reference in your text.')).toBeVisible()
  await paragraph.click({ position: { x: 4, y: 8 } })
  const link = paragraph.getByRole('link', { name: 'Table 1' })
  await expect(link).toHaveAttribute('href', '#tbl-treatment-means')
  await expect(table).toHaveAttribute('id', 'tbl-treatment-means')

  await trigger.click()
  await page.getByRole('button', { name: 'Copy reference' }).click()
  await expect(page.getByText('Copied @tbl-treatment-means')).toBeVisible()
  await trigger.click()
  await page.getByRole('button', { name: 'Find in text (1)' }).click()
  await expect(link).toBeFocused()
  await page.getByRole('button', { name: 'Back to Table 1' }).click()
  await expect(trigger).toBeFocused()
})

test('shows generated table code only inside Source with one execution message in the example', async ({ page }) => {
  await page.goto('/demo')
  const table = page.locator('.structured-output-table').filter({ has: page.getByRole('button', { name: 'Reference Table 1' }) })
  const header = table.locator('.structured-output-header')
  await expect(header.getByRole('button')).toHaveText(['Reference', 'Edit'])
  await expect(header).toBeVisible()
  await expect(header).not.toContainText('Table 1')
  const caption = table.locator('figcaption')
  await expect(caption).toContainText('Table 1.')
  const captionBox = (await caption.boundingBox())!
  const actionsBox = (await header.boundingBox())!
  expect(actionsBox.x).toBeGreaterThanOrEqual(captionBox.x + captionBox.width - 1)
  expect(Math.abs((actionsBox.y + actionsBox.height / 2) - (captionBox.y + captionBox.height / 2))).toBeLessThan(20)
  for (const cellId of ['cell-python-table', 'cell-r-figure']) {
    const producer = page.locator(`.structured-code-cell[data-dm-id="${cellId}"]`)
    await expect(producer).toBeAttached()
    await expect(producer).toBeHidden()
  }
  await expect(table.locator('.output-source-editor .cm-editor')).toHaveCount(0)
  await table.getByRole('button', { name: 'Edit Table 1' }).click()
  const editor = table.locator('.structured-output-editor')
  await expect(editor.getByRole('textbox', { name: 'Alt text (image description)' })).toBeHidden()
  const source = editor.locator('details').filter({ hasText: 'Source · Generated in Python' })
  await expect(source).not.toHaveAttribute('open')
  await source.locator('summary').click()
  await expect(source.locator('.cm-content')).toBeVisible()
  await expect(table.locator('.managed-source-note')).toHaveCount(0)
  await expect(source.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')
  await expect(source.getByRole('link', {name: 'Open in the desktop app to update the result.', exact: true})).toHaveCount(1)
  await expect(source.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0)
  await expect(table.getByRole('table')).toBeVisible()
})

test.describe('table actions on a narrow touchscreen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('can close the comment sheet and inspect the table source', async ({ page }) => {
    await page.goto('/demo')
    const passage = page.locator('.structured-editor-content .dm-review-thread[data-review-anchor]').first()
    await passage.evaluate(element => element.scrollIntoView({ block: 'center' }))
    await passage.tap()
    const comments = page.locator('dialog.mobile-review-sheet')
    await comments.getByRole('button', { name: 'Close comments', exact: true }).tap()
    await expect(comments).toBeHidden()
    await page.locator('.phone-reading-tools').getByRole('button', { name: 'Edit', exact: true }).tap()
    const table = page.locator('.structured-output-table[data-cell-id="cell-python-table"]')
    await table.evaluate(element => element.scrollIntoView({ block: 'center' }))
    await table.getByRole('button', { name: 'Edit Table 1' }).tap()
    const source = table.locator('details.semantic-object-provenance')
    await source.locator('summary').evaluate(element => element.scrollIntoView({ block: 'center' }))
    await source.locator('summary').tap()
    await expect(source.locator('.cm-content')).toBeVisible()
  })
})

test('shares code edited in a table inspector and preserves the retained result for readers', async ({ browser, baseURL }) => {
  const source = '# Results\n\nSee @tbl-result.\n\n~~~r {#cell-table .execute output="table" reference="tbl-result"}\n'
    + 'data.frame(mean = 12)\n~~~\n\n'
    + `<!-- dm-output:start cell="cell-table" run="sha256:fixture" -->\n${tableRows}\n: Original caption. {#tbl-result}\n<!-- dm-output:end -->\n`
  const shared = await startSharedManuscript(browser, baseURL!, source)
  try {
    const editor = await shared.open('editor')
    const reader = await shared.open('viewer')
    await reader.getByRole('button', { name: 'Reference Table 1' }).click()
    await expect(reader.getByRole('button', { name: 'Insert in text' })).toHaveCount(0)
    await reader.getByRole('button', { name: 'Find in text (1)' }).click()
    await expect(reader.getByRole('link', { name: 'Table 1' })).toBeFocused()
    await editor.getByRole('button', { name: 'Edit Table 1' }).click()
    await reader.getByRole('button', { name: 'Details for Table 1' }).click()
    for (const page of [editor, reader]) await page.locator('.structured-output-table summary').click()

    const code = editor.locator('.output-source-editor .cm-content')
    const readerCode = reader.locator('.output-source-editor .cm-content')
    await expect(code).toHaveAttribute('contenteditable', 'true')
    await expect(readerCode).toHaveAttribute('contenteditable', 'false')
    await editor.bringToFront()
    await code.press('ControlOrMeta+a')
    await editor.keyboard.insertText('data.frame(mean = 20)')
    await expect(readerCode).toHaveText('data.frame(mean = 20)')
    await expect(reader.locator('.structured-output-table figcaption')).toHaveText('Table 1. Original caption.')
    await expect(reader.locator('.structured-output-table td').last()).toHaveText('12')
  } finally {
    await shared.close()
  }
})

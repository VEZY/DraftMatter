import { expect, test } from '@playwright/test'

test('numbers follow rendered manuscript lines as the editor reflows and darken individually on hover', async ({ page }) => {
  const prose = 'The manuscript describes a repeatable field study with independently measured outcomes. '.repeat(9).trim()
  const source = `# Field study\n\nOpening paragraph.\n\n${prose}\n\n~~~text\nRetained literal source.\n~~~\n\nClosing paragraph.\n`
  await page.addInitScript(source => {
    localStorage.setItem('draftmatter.structured-source.v1', source)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, source)
  await page.goto('/draft')

  const editor = page.getByRole('textbox', { name: 'Rendered manuscript editor', exact: true })
  const paragraph = editor.locator('p').filter({ hasText: prose })
  const gutter = page.locator('.manuscript-line-gutter')
  const numbers = gutter.locator('span')
  await expect(gutter).toHaveAttribute('aria-hidden', 'true')
  await expect(numbers.first()).toHaveText('1')

  const wrappedRows = () => paragraph.evaluate(element => {
    const box = element.getBoundingClientRect()
    const height = parseFloat(getComputedStyle(element).lineHeight)
    return Array.from({ length: Math.round(box.height / height) }, (_, index) => box.top + (index + 0.5) * height)
  })
  const assertAligned = async () => {
    const rows = await wrappedRows()
    // The title, opening and closing paragraphs each contribute one row.
    await expect(numbers).toHaveCount(rows.length + 3)
    const positions = await numbers.evaluateAll(elements => elements.slice(2, -1).map(element => {
      const rect = element.getBoundingClientRect()
      return rect.top + rect.height / 2
    }))
    positions.forEach((position, index) => expect(Math.abs(position - rows[index])).toBeLessThan(3))
    return rows.length
  }
  const wideRows = await assertAligned()
  expect(wideRows).toBeGreaterThan(1)
  await expect(numbers.nth(1)).toHaveCSS('color', 'rgb(117, 117, 117)')
  await numbers.nth(1).hover()
  await expect(numbers.nth(1)).toHaveCSS('color', 'rgb(36, 36, 36)')
  await expect(numbers.first()).toHaveCSS('color', 'rgb(117, 117, 117)')

  await page.setViewportSize({ width: 390, height: 844 })
  expect(await assertAligned()).toBeGreaterThan(wideRows)
  expect((await numbers.first().boundingBox())!.x).toBeGreaterThanOrEqual(0)

  await paragraph.evaluate(element => {
    element.closest<HTMLElement>('.structured-editor-content')!.focus()
    getSelection()!.collapse(element.lastChild, element.lastChild!.textContent!.length)
  })
  const beforeEdit = await wrappedRows()
  await page.keyboard.insertText(` ${prose}`)
  await expect.poll(async () => (await wrappedRows()).length).toBeGreaterThan(beforeEdit.length)
  expect(await assertAligned()).toBeGreaterThan(beforeEdit.length)
})

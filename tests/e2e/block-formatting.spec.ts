import { selectRenderedTextWithMouse } from './rendered-selection'
import { showWritingTools } from './writing-tools'
import { expect, test } from '@playwright/test'

const source = `# Formatting controls

Promote this paragraph.

Bullet this paragraph.

Number this paragraph.

Quote this paragraph.
`

test.describe('DM-P1-03 rendered block formatting', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((portableSource) => {
      if (!localStorage.getItem('draftmatter.structured-source.v1')) {
        localStorage.setItem('draftmatter.structured-source.v1', portableSource)
        localStorage.setItem('draftmatter.structured-mode.v1', 'true')
      }
    }, source)
    await page.goto('/draft')
  })

  test('applies heading, list, and quotation styles and reopens their portable source', async ({ page }) => {
    const manuscript = page.getByRole('article', { name: 'Editable manuscript' })
    const styles = page.getByLabel('Block style')

    await manuscript.getByText('Bullet this paragraph.', { exact: true }).selectText()
    await showWritingTools(page)
    await styles.selectOption('bullets')
    await expect(manuscript.getByRole('listitem').filter({ hasText: 'Bullet this paragraph.' })).toBeVisible()

    await manuscript.getByText('Promote this paragraph.', { exact: true }).selectText()
    await showWritingTools(page)
    await styles.selectOption('heading-2')
    await expect(manuscript.getByRole('heading', { level: 2, name: 'Promote this paragraph.' })).toBeVisible()

    await manuscript.getByText('Number this paragraph.', { exact: true }).selectText()
    await showWritingTools(page)
    await styles.selectOption('numbering')
    await expect(manuscript.getByRole('listitem').filter({ hasText: 'Number this paragraph.' })).toBeVisible()

    await manuscript.getByText('Quote this paragraph.', { exact: true }).selectText()
    await showWritingTools(page)
    await styles.selectOption('quote')
    await expect(manuscript.getByRole('blockquote')).toContainText('Quote this paragraph.')

    await expect.poll(() => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')).toContain('> Quote this paragraph.')
    const portable = await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
    expect(portable).toContain('## Promote this paragraph.')
    expect(portable).toContain('- Bullet this paragraph.')
    expect(portable).toContain('1. Number this paragraph.')
    expect(portable).toContain('> Quote this paragraph.')

    await page.reload()
    await expect(manuscript.getByRole('heading', { level: 2, name: 'Promote this paragraph.' })).toBeVisible()
    await expect(manuscript.getByRole('listitem')).toHaveCount(2)
    await expect(manuscript.getByRole('blockquote')).toContainText('Quote this paragraph.')
  })
})

test('typing an ordered list marker numbers the next item immediately on Enter', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('draftmatter.structured-source.v1', '# Ordered list test\n\nTemporary line.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  const editor = page.getByRole('textbox', { name: 'Rendered manuscript editor' })
  await selectRenderedTextWithMouse(page, editor.locator(':scope > p'), 'Temporary line.')
  await page.keyboard.type('1. First')
  const items = editor.locator('ol > li')
  await expect(items).toHaveCount(1)
  await expect(items.first()).toHaveText('First')
  await page.keyboard.press('Enter')
  await expect(items).toHaveCount(2)
  await page.keyboard.type('Second')
  await expect(items.last()).toHaveText('Second')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).toContain('1. First\n2. Second')
})

test('typing Markdown turns markers into editable structure and saves portable Markdown', async ({ page }) => {
  test.slow()
  await page.addInitScript(() => {
    if (localStorage.getItem('draftmatter.structured-source.v1')) return
    localStorage.setItem('draftmatter.structured-source.v1', '# Typing test\n\nHeading target.\n\nBullets target.\n\nProse target.\n\nFigure target.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  const editor = page.getByRole('textbox', { name: 'Rendered manuscript editor' })
  const replaceParagraph = async (target: string, value: string) => {
    await selectRenderedTextWithMouse(page, editor.getByText(target, { exact: true }), target)
    await page.keyboard.type(value)
  }

  await replaceParagraph('Heading target.', '# Introduction')
  await expect(editor.getByRole('heading', { level: 1, name: 'Introduction' })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('## Context')
  await expect(editor.getByRole('heading', { level: 2, name: 'Context' })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('###### Detail')
  await expect(editor.getByRole('heading', { level: 6, name: 'Detail' })).toBeVisible()

  await replaceParagraph('Bullets target.', '- A bullet')
  await expect(editor.locator('ul > li')).toHaveText('A bullet')
  await page.keyboard.press('Enter')
  await page.keyboard.type('[x] A task')
  const task = editor.locator('ul > li').last()
  await expect(task).toContainText('A task')
  await expect(task.getByRole('checkbox')).toBeChecked()

  await replaceParagraph('Prose target.', 'A **bold** and *italic* [link](https://example.com/) with `code`.')
  await expect(editor.locator('strong').getByText('bold', { exact: true })).toBeVisible()
  await expect(editor.locator('em')).toHaveText('italic')
  await expect(editor.getByRole('link', { name: 'link' })).toHaveAttribute('href', 'https://example.com/')
  await expect(editor.locator('code')).toHaveText('code')

  await replaceParagraph('Figure target.', '![Canopy](/fixtures/canopy-response.svg)')
  await page.keyboard.press('Enter')
  await expect(editor.getByRole('img', { name: 'Canopy' })).toBeVisible()
  const portable = () => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
  await expect.poll(portable).toContain('![Canopy](/fixtures/canopy-response.svg)')
  const saved = await portable()
  expect(saved).toContain('# Introduction\n\n## Context\n\n###### Detail')
  expect(saved).toContain('- A bullet\n- [x] A task')
  expect(saved).toContain('A **bold** and *italic* [link](https://example.com/) with `code`.')
  await page.reload()
  await expect(editor.getByRole('heading', { level: 6, name: 'Detail' })).toBeVisible()
  await expect(editor.getByRole('checkbox')).toBeChecked()
  await expect(editor.getByRole('img', { name: 'Canopy' })).toBeVisible()
})

test('keeps an external Markdown image URL without requesting it', async ({ page }) => {
  const source = '# External image test\n\n![External canopy](https://example.invalid/canopy.png)\n'
  await page.addInitScript((markdown) => {
    localStorage.setItem('draftmatter.structured-source.v1', markdown)
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  }, source)
  const requests: string[] = []
  await page.route('https://example.invalid/**', async (route) => {
    requests.push(route.request().url())
    await route.abort()
  })
  await page.goto('/draft')
  const editor = page.getByRole('textbox', { name: 'Rendered manuscript editor' })
  await expect(editor.getByText(/External canopy · External image\. Add a copy/)).toBeVisible()
  await expect(editor.locator('img[src]')).toHaveCount(0)
  expect(requests).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).toBe(source)
})

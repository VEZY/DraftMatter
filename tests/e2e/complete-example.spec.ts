import { expect, test } from '@playwright/test'

test.describe('built-in complete example', () => {
  test('allows a direct reading link and starts the tour on a fresh reset', async ({ page }) => {
    await page.goto('/demo?tour=0')
    await expect(page.locator('.project-switcher-name')).toHaveText('Complete example paper')
    await expect(page.locator('.example-tour')).toHaveCount(0)
    await page.getByRole('link', { name: 'Reset example' }).click()
    await expect(page.locator('.example-tour h2')).toHaveText('Explore this paper')
  })

  test('introduces the command palette in the guided tour', async ({ page }) => {
    await page.goto('/tutorial')

    const tour = page.locator('.example-tour')
    await expect(tour).toContainText('Explore this paper')
    await tour.getByRole('button', { name: 'Next' }).click()

    await expect(tour).toContainText('Find any tool in seconds')
    await expect(tour).toContainText('Press ⌘P (Ctrl+P on Windows and Linux)')
    await expect(page.locator('.command-button')).toHaveClass(/example-tour-target/)
    await expect(tour.locator('.example-tour-progress > span')).toHaveCount(35)
  })

  test('prioritizes action search and keeps compact tools accessible across header breakpoints', async ({ page }) => {
    await page.goto('/draft')
    for (const width of [1440, 1024, 880]) {
      await page.setViewportSize({ width, height: 900 })
      const code = page.locator('.topbar-code-workspace')
      const finder = page.getByRole('button', { name: 'Open command menu', exact: true })
      await expect(code).toBeVisible()
      await expect(code).toHaveAttribute('data-tooltip', /^Code & computation/)
      await expect(finder).toContainText('Find a tool or action')
      await expect(page.locator('.topbar').getByRole('button', { name: 'Review options', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible()
      const layout = await page.locator('.topbar').evaluate((header) => {
        const brand = header.querySelector('.brand-block')!.getBoundingClientRect()
        const search = header.querySelector('.writing-command')!.getBoundingClientRect()
        const actions = header.querySelector('.topbar-actions')!.getBoundingClientRect()
        const code = header.querySelector('.topbar-code-workspace')!.getBoundingClientRect()
        return { searchWidth: search.width, codeWidth: code.width, before: search.left - brand.right, after: actions.left - search.right }
      })
      expect(layout.searchWidth).toBeGreaterThan(layout.codeWidth * 3)
      expect(layout.before).toBeGreaterThanOrEqual(8)
      expect(layout.after).toBeGreaterThanOrEqual(8)
    }
  })

  test('keeps long-outline click and keyboard navigation inside their panels', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 600 })
    await page.goto('/draft')
    await page.evaluate(() => localStorage.clear())
    await page.reload()

    await page.locator('.project-switcher').click()
    await page.getByRole('button', { name: /Open complete example/ }).click()

    const outline = page.getByRole('complementary', { name: 'Manuscript outline' })
    const tree = outline.locator('.outline-tree')
    await expect(page.locator('.project-switcher-name')).toHaveText('Complete example paper')
    // Main sections start compact; exercise overflow after explicitly opening
    // their subsections rather than depending on an initially expanded plan.
    while (await tree.getByRole('button', { name: /^Expand / }).count()) {
      await tree.getByRole('button', { name: /^Expand / }).first().click()
    }
    await expect.poll(() => tree.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight)).toBe(await page.evaluate(() => window.innerHeight))
    await expect(page.locator('.editor-area')).toHaveCSS('scroll-behavior', 'auto')

    const finalSection = tree.getByRole('button').filter({ hasText: 'Data and code availability' })
    await finalSection.click()
    await expect.poll(() => page.locator('.editor-area').evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)

    await finalSection.press('ArrowUp')
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)

    await page.getByRole('heading', { name: 'Data and code availability', exact: true }).click()
    await page.getByRole('textbox', { name: 'Rendered manuscript editor' }).press('ArrowUp')
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  })

  test('opens from the project menu and remains complete after reload', async ({ page }) => {
    await page.goto('/draft')
    await page.evaluate(() => localStorage.clear())
    await page.reload()

    await page.locator('.project-switcher').click()
    await page.getByRole('button', { name: /Open complete example/ }).click()

    const manuscript = page.getByRole('article', { name: 'Editable manuscript' })
    await expect(page.locator('.project-switcher-name')).toHaveText('Complete example paper')
    await expect(page.locator('.example-tour h2')).toHaveText('Explore this paper')
    await page.getByRole('button', { name: 'Skip guided tour' }).click()
    await expect(manuscript.getByRole('heading', { level: 1 })).toHaveText('DraftMatter: make science reproducible and inspectable')
    await expect(manuscript.getByRole('heading', { name: 'Appendix: calculations' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Manage manuscript authors, 1 listed' })).toBeVisible()
    await expect(manuscript.getByText(/Hardwicke et al., 2018/).first()).toBeVisible()
    await expect(manuscript.locator('.structured-cross-reference[data-reference-status="valid"]')).toHaveCount(3)
    const inlineReferenceWidths = await manuscript.locator('.structured-cross-reference[data-reference-status="valid"]').evaluateAll((references) =>
      references.map((reference) => ({
        reference: reference.getBoundingClientRect().width,
        link: reference.querySelector('.structured-cross-reference-link')!.getBoundingClientRect().width,
        editPosition: getComputedStyle(reference.querySelector('.structured-cross-reference-edit')!).position,
      })),
    )
    expect(inlineReferenceWidths.every(({ reference, link, editPosition }) =>
      editPosition === 'absolute' && Math.abs(reference - link) <= 1,
    )).toBe(true)
    await expect(manuscript.locator('.structured-output-image')).toHaveCount(1)
    await expect(manuscript.locator('.structured-output-table')).toHaveCount(1)
    await expect(manuscript.locator('.structured-code-cell[data-language="python"]')).toHaveCount(1)
    await expect(manuscript.locator('.structured-code-cell[data-language="r"]')).toHaveCount(1)
    await expect(manuscript.getByRole('button', { name: /^Inspect computed value unaided_rate:/ })).toHaveCount(2)
    await expect(manuscript.getByRole('button', { name: /^Inspect computed value assisted_rate:/ })).toHaveCount(2)
    await expect(manuscript.locator('.structured-output-image img').first()).toHaveAttribute('src', /^data:image\/svg\+xml/)

    const review = page.getByRole('complementary', { name: 'Manuscript comments' })
    await expect(review.locator('.portable-review-card').filter({ hasText: 'help from the original authors' }).first()).toBeVisible()
    await expect(review.getByText(/denominator/i).first()).toBeVisible()

    await page.reload()
    await expect(page.locator('.project-switcher-name')).toHaveText('Complete example paper')
    await expect(page.locator('.example-tour')).toHaveCount(0)
    await expect(manuscript.locator('.structured-output-image img')).toHaveCount(1)
    await expect(manuscript.locator('.structured-output-image img').first()).toHaveAttribute('src', /^data:image\/svg\+xml/)
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('draftmatter.citations.v1') ?? '[]').length)).toBe(12)

    await page.locator('.project-switcher').click()
    await expect(page.locator('.project-menu-current')).toContainText('Built-in example · copy before execution')
    await expect(page.getByRole('button', { name: /Open complete example/ })).toBeVisible()
  })
})

test('keeps the reviewed Results sentence in the correct demo projection', async ({page}) => {
  await page.goto('/demo')
  await page.getByRole('button', {name:'Review options', exact:true}).click()
  const views = page.getByRole('group', {name:'Manuscript view'})
  const editor = page.locator('.structured-manuscript-editor')
  for (const mode of ['In text', 'Margin notes', 'Original text', 'Final preview', 'In text']) {
    await views.getByRole('button', {name:mode, exact:true}).click()
    if (mode === 'Original text' || mode === 'Final preview') {
      await expect(editor.locator('.dm-review-proposal')).toHaveCount(0)
      await expect(editor).toContainText(mode === 'Original text' ? 'when assistance was included' : 'when cases that required help from the original authors were included')
      await expect(page.getByRole('complementary', {name:'Manuscript comments'})).toBeHidden()
    } else {
      await expect(editor.locator('.dm-review-proposal').first()).toContainText('required help')
    }
  }
})

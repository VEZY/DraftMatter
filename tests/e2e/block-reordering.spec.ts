import { expect, test } from '@playwright/test'

const source = `# Reordering

## Introduction

First introduction block.

Second introduction block.

| Sample | Estimate |
| --- | ---: |
| Control | 12 |
: Sample estimates.

## Methods

Methods stay with this heading.

## Results

Results stay last.
`

test.describe('section and block drag handles', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript((portableSource) => {
      localStorage.setItem('draftmatter.structured-source.v1', portableSource)
      localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    }, source)
    await page.goto('/draft')
  })

  test('previews the paragraph during drag and cuts and pastes it from the handle', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const handle = page.getByRole('button', { name: 'Move block paragraph “First introduction block.”' })
    await handle.hover()
    const bounds = (await handle.boundingBox())!
    await page.mouse.down()
    await page.mouse.move(bounds.x + 45, bounds.y + 12)
    await expect(page.locator('.structured-block-preview')).toContainText('First introduction block.')
    await page.mouse.up()
    await expect(page.locator('.structured-block-preview')).toHaveCount(0)
    await handle.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Cut', exact: true }).click()
    await expect(handle).toHaveCount(0)
    await page.locator('.ProseMirror p').filter({ hasText: 'Results stay last.' }).click({ clickCount: 3 })
    await page.keyboard.press('ControlOrMeta+v')
    await expect(handle).toHaveCount(1)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).toMatch(/## Results\s+First introduction block\./)
  })

  test('shows table contents under the pointer and copies the full table', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const handle = page.locator('.structured-block-drag-handle:has(+ .structured-table-card)')
    await handle.hover()
    const bounds = (await handle.boundingBox())!
    await page.mouse.down()
    await page.mouse.move(bounds.x + 45, bounds.y + 12)
    await expect(page.locator('.structured-block-preview table')).toContainText('Control')
    await page.mouse.up()
    await handle.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Copy', exact: true }).click()
    await page.locator('.ProseMirror p').filter({ hasText: 'Results stay last.' }).click({ clickCount: 3 })
    await page.keyboard.press('ControlOrMeta+v')
    await expect(page.locator('.structured-table-card table').filter({ hasText: 'Control' })).toHaveCount(2)
  })

  test('moves a section with its content and moves one paragraph independently', async ({ page }) => {
    const methods = page.getByRole('button', { name: 'Move section Methods' })
    const introduction = page.getByRole('heading', { name: 'Introduction', exact: true })
    await methods.dragTo(introduction)

    await expect.poll(async () => {
      const portable = await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
      return portable.indexOf('## Methods') < portable.indexOf('Methods stay with this heading.')
        && portable.indexOf('Methods stay with this heading.') < portable.indexOf('## Introduction')
    }).toBe(true)

    const second = page.getByRole('button', { name: 'Move block paragraph “Second introduction block.”' })
    const first = page.getByText('First introduction block.', { exact: true })
    await second.dragTo(first)

    await expect.poll(async () => {
      const portable = await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1') ?? '')
      return portable.indexOf('## Introduction') < portable.indexOf('Second introduction block.')
        && portable.indexOf('Second introduction block.') < portable.indexOf('First introduction block.')
        && portable.indexOf('First introduction block.') < portable.indexOf('## Results')
    }).toBe(true)
  })
})

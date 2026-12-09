import { writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { createServer } from 'vite'

// Inspect the laid-out text itself, independently of the exporter's word markers.
async function renderedRows(page: Page) {
  return page.locator('main p').evaluate(paragraph => {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    const rows: { top: number, left: number, right: number }[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue
        let row = rows.at(-1)
        // A column break moves right and back to the top of the document.
        if (!row || Math.abs(rect.top - row.top) > 2 || rect.left - row.right > 28) {
          row = { top: rect.top, left: rect.left, right: rect.right }
          rows.push(row)
        }
        row.right = rect.right
      }
    }
    const anchors = [...paragraph.querySelectorAll('[data-print-line]')].map(marker => marker.getBoundingClientRect())
    return rows.map(row => anchors.filter(rect => Math.abs(rect.top - row.top) < 3 && rect.left >= row.left - 1 && rect.left <= row.right + 1).length)
  })
}

test('downloaded HTML numbers every visible row again when the reader reflows', async ({ page }, testInfo) => {
  const prose = 'Independent reviewers can inspect **the data** and _the analysis_ to understand reproducibility and computational measurements. '.repeat(8).trim()
  const source = `# Review copy\n\n## Abstract {.unnumbered}\n\n${prose}\n\n## Methods\n\n- Archived data\n- Analysis code\n`
  const file = testInfo.outputPath('numbered.html')
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' })
  try {
    const { renderNativeHtmlExport } = await vite.ssrLoadModule('/src/nativeHtmlExport.ts')
    await writeFile(file, renderNativeHtmlExport(source, { lineNumbers: true }))
  } finally { await vite.close() }
  // Block every network request while still letting WebKit load a file URL.
  await page.route(/^https?:/, route => route.abort())
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.goto(pathToFileURL(file).href)
  const markers = page.locator('main [data-print-line]')
  await expect(page.getByRole('heading', { name: 'Abstract' }).locator('[data-print-line]')).toHaveAttribute('data-print-line', '1')
  await expect(page.locator('header [data-print-line]')).toHaveCount(0)
  const wide = await markers.count()
  const verify = async () => {
    const values = await markers.evaluateAll(items => items.map(item => Number(item.getAttribute('data-print-line'))))
    expect(values).toEqual(values.map((_, i) => i + 1))
    const rows = await renderedRows(page)
    expect(rows.length).toBeGreaterThan(5)
    expect(rows.every(count => count === 1)).toBe(true)
    expect(await page.locator('main p [data-print-line]').count()).toBe(rows.length)
    const largestGutterShift = await markers.evaluateAll(items => Math.max(...items.map(item => {
      const rect = item.getBoundingClientRect()
      const columns = Array.from(item.closest('.publication-source-line')!.getClientRects())
      const column = columns.find(fragment => rect.left >= fragment.left - 1 && rect.left < fragment.right)!
      const measuredInset = Number.parseFloat((item as HTMLElement).style.getPropertyValue('--line-inset'))
      return Math.abs(rect.left - column.left - measuredInset)
    })))
    expect(largestGutterShift).toBeLessThan(1)
  }
  await verify()
  await page.setViewportSize({ width: 360, height: 800 })
  await expect.poll(() => markers.count()).toBeGreaterThan(wide)
  await verify()
  await page.setViewportSize({ width: 1100, height: 900 })
  await expect.poll(() => markers.count()).toBe(wide)
  await page.addStyleTag({ content: 'main { column-count: 2; column-gap: 3rem }' })
  await expect.poll(() => markers.count()).toBeGreaterThan(wide)
  await verify()
})

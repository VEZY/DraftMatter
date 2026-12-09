import { expect, test } from '@playwright/test'
import { createReviewThread } from '../../src/reviewOperations'
import { parseReviewMarkup } from '../../src/reviewMarkup'

const body = '# Paper\n\nSee @tbl-estimates.\n\n```python {#counts .execute output="table"}\nprint(12)\n```\n\n<!-- dm-output:start cell="counts" run="sha256:example" -->\n| Sample | Estimate |\n| --- | ---: |\n| Control | 12 |\n: Estimates. {#tbl-estimates}\n<!-- dm-output:end -->\n\nCheck these values.\n\n## Results\n\nDestination.'
const quote = 'Check these values.'
const source = createReviewThread(body, { start: body.indexOf(quote), end: body.indexOf(quote) + quote.length, author: {id: 'reviewer', name: 'Reviewer'}, message: 'Keep this discussion.' }).document.source

for (const kind of ['table', 'figure', 'value', 'comment'] as const) {
  test(`moves the ${kind} into Results with its original identity`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.addInitScript(text => {
      localStorage.setItem('draftmatter.structured-source.v1', text)
      localStorage.setItem('draftmatter.structured-mode.v1', 'true')
    }, kind === 'figure' ? source.replace('output="table"', 'output="figure"').replace('| Sample | Estimate |\n| --- | ---: |\n| Control | 12 |\n: Estimates. {#tbl-estimates}', '![Original figure](figures/test.svg){#fig-original}') : kind === 'value' ? source.replace('See @tbl-estimates.', 'Calculated {{original_rate}}.') : source)
    await page.goto('/draft')
    const handle = kind === 'table' ? page.getByRole('button', { name: 'Move block Python reproducible table source' })
      : kind === 'figure' ? page.getByRole('button', { name: 'Move block Python reproducible figure source' })
      : kind === 'value' ? page.getByRole('button', { name: /Move block paragraph.*Calculated/ })
      : page.getByRole('button', { name: /Move block paragraph.*Check these values/ })
    await handle.click({ button: 'right' })
    await page.getByRole('menuitem', {name:'Cut', exact:true}).click()
    await expect(handle).toHaveCount(0)
    await page.locator('.ProseMirror p').filter({ hasText: 'Destination.' }).click({ clickCount: 3 })
    await page.keyboard.press('ControlOrMeta+v')
    await expect.poll(async () => {
      const current = await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1')!)
      const results = current.split('## Results')[1] ?? ''
      if (kind === 'table') return results.includes('print(12)') && results.includes('Control | 12') && results.includes('{#tbl-estimates}') && current.includes('@tbl-estimates')
      if (kind === 'figure') return results.includes('print(12)') && results.includes('figures/test.svg') && results.includes('#fig-original')
      if (kind === 'value') return results.includes('{{original_rate}}')
      const review = parseReviewMarkup(current)
      return results.includes(quote) && review.threads[0]?.status === 'open' && review.ranges.some(range => range.complete && current.slice(range.start, range.end).includes(quote))
    }).toBe(true)
  })
}

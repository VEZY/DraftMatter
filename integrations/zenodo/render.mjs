import { renderPreprintHeader } from '../../src/preprintHeader.ts'
import { numberPublicationLines } from '../../src/publicationPrintLines.ts'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const logo = readFileSync(new URL('../../public/draftmatter-pencil-lockup.svg', import.meta.url)).toString('base64')

export function stampPreprint(html, record, version) {
  return renderPreprintHeader(html, logo, version, record)
}

export async function renderPdf(html, { reader, doi }, authors) {
  const byline = authors.length === 1 ? authors[0] : authors[0] + ' et al.'
  const row = 'width:100%;margin:0 16mm;display:flex;align-items:baseline;justify-content:space-between;gap:1em;font:8pt/1.3 sans-serif;color:#596960'
  const rule = '.5pt solid #d5ddd7'
  const footerTemplate = `<div style="${row};margin-bottom:4mm;border-top:${rule};padding-top:1mm"><span>DraftMatter · <a style="color:inherit;text-decoration:none" href="${reader}">${reader}</a></span><a style="color:inherit" href="${reader}">${doi}</a></div>`
  const browser = await chromium.launch({ chromiumSandbox: true })
  // Stop the browser even if a large or malformed document stalls layout.
  const deadline = setTimeout(() => { void browser.close().catch(() => {}) }, 45_000)
  try {
    const page = await browser.newPage({ javaScriptEnabled: false, serviceWorkers: 'block' })
    await page.route('**/*', route => route.abort())
    await page.setContent(html)
    const authorLabel = await page.evaluate(name => CSS.escape(name), byline)
    const headerStyle = `width:50%;font:8pt/1.3 sans-serif;color:#596960;vertical-align:bottom;margin-bottom:4mm;padding-bottom:1mm;border-bottom:${rule};white-space:nowrap;overflow:hidden;text-overflow:ellipsis`
    await page.evaluate(css => {
      const style = document.createElement('style')
      style.textContent = css
      document.head.append(style)
    }, `
      @page {
        @top-left { ${headerStyle};content:"${authorLabel}" }
        @top-right { ${headerStyle};text-align:right;content:counter(page) }
      }
      @page :first { @top-left { content:none;border:0 } @top-right { content:none;border:0 } }
    `)
    await page.emulateMedia({ media: 'print' })
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(numberPublicationLines)
    return await page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate })
  } finally { clearTimeout(deadline); await browser.close() }
}

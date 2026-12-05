import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium, expect } from '@playwright/test'
import { sandboxPublisher } from './publisher.mjs'

test('example manuscript → delegated connection → sandbox deposit → DOI reader and backlink', async t => {
  const origin = 'http://127.0.0.1:4189'
  const sandbox = 'https://sandbox.zenodo.org'
  const doi = '10.5072/zenodo.42'
  const files = new Map()
  let creates = 0, publications = 0, failVerification = true
  let metadata = { prereserve_doi: { doi } }
  const record = () => ({ id: 42, doi, conceptdoi: '10.5072/zenodo.41', metadata, files: [...files].map(([key, data]) => ({ key, size: data.length })) })
  const api = async (url, init) => {
    const path = new URL(url).pathname
    assert.equal(new URL(url).origin, sandbox)
    if (path === '/oauth/token') {
      assert.equal(init.body.get('code'), 'one-time-code')
      return Response.json({ access_token: 'fixture-token' })
    }
    if (path === '/api/records/42') {
      if (failVerification) { failVerification = false; return new Response(null, {status: 404}) }
      return Response.json(record())
    }
    assert.equal(init.headers.Authorization, 'Bearer fixture-token')
    if (path === '/api/records/42/draft') return Response.json({ pids: {} })
    if (path === '/api/records/42/draft/pids/doi') return Response.json({ pids: { doi: { identifier: doi } } })
    if (path === '/api/deposit/depositions') {
      creates++
      return Response.json({ id: 42, metadata: { prereserve_doi: { doi: '10.5281/zenodo.42' } }, links: { bucket: sandbox + '/api/files/abcd' } })
    }
    if (path.startsWith('/api/files/abcd/')) files.set(path.split('/').pop(), init.body)
    else if (path.endsWith('/actions/publish')) publications++
    else if (init.method === 'PUT') metadata = JSON.parse(init.body).metadata
    return Response.json({ submitted: Boolean(publications), metadata })
  }
  const server = await createServer({ configFile: false, plugins: [react(), {
    name: 'sandbox-fixture', configureServer(vite) {
      vite.middlewares.use(sandboxPublisher({ localOrigin: origin, readerOrigin: origin, clientId: 'fixture', clientSecret: 'fixture', request: api }))
    },
  }], define: { 'import.meta.env.VITE_DM_ZENODO_SANDBOX': 'true' }, server: { host: '127.0.0.1', port: 4189, strictPort: true } })
  await server.listen()
  t.after(() => server.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const context = await browser.newContext()
  const page = await context.newPage()
  // Playwright's routing skips redirect targets. Start a fresh navigation
  // to the backend's exact authorization URL so the provider stays simulated.
  await context.route(origin + '/api/zenodo/connect', async route => {
    const response = await route.fetch({ maxRedirects: 0 })
    assert.equal(response.status(), 303)
    const target = response.headers().location
    assert.equal(new URL(target).origin, sandbox)
    await route.fulfill({ contentType: 'text/html', headers: { 'Set-Cookie': response.headers()['set-cookie'] }, body: '<script>location.replace(' + JSON.stringify(target) + ')</script>' })
  })
  await context.route(sandbox + '/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/oauth/authorize') {
      assert.equal(url.searchParams.get('scope'), 'deposit:write deposit:actions')
      const target = new URL(url.searchParams.get('redirect_uri'))
      target.searchParams.set('state', url.searchParams.get('state'))
      target.searchParams.set('code', 'one-time-code')
      return route.fulfill({ contentType: 'text/html', body: '<a href="' + target + '">Authorize DraftMatter</a>' })
    }
    if (url.pathname === '/records/42') return route.fulfill({ contentType: 'text/html', body: metadata.description })
    if (url.pathname.endsWith('/paper.html/content')) return route.fulfill({ body: files.get('paper.html'), contentType: 'text/html' })
    assert.match(url.pathname, /^\/api\/records\/4[12]$/)
    return route.fulfill({ json: record() })
  })
  assert.equal((await context.request.get(origin + '/api/zenodo/callback?state=bad&code=no')).status(), 403)
  await page.goto(origin + '/demo')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: /Require current/ })).toBeChecked()
  // Intercept the system dialog while exercising the ordinary PDF menu entry.
  await page.evaluate(() => { window.print = () => {} })
  await page.getByRole('button', { name: /PDF Print-ready/ }).click()
  const printRoot = page.locator('[data-draftmatter-print-root]')
  await expect(printRoot.locator('.print-line-start').first()).toBeAttached()
  await page.emulateMedia({ media: 'print' })
  assert.equal(await printRoot.locator('main p').first().evaluate(el => getComputedStyle(el).textAlign), 'justify')
  await expect(printRoot.locator('.preprint-masthead')).toHaveCount(0)
  const localPdf = await page.pdf({ format: 'A4' })
  await page.emulateMedia({ media: 'screen' })
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByRole('button', { name: /Publish to Zenodo/ }).click()
  const dialog = page.getByRole('dialog', { name: /Publish a preprint|Preprint published/ })
  await expect(dialog).toContainText('Rémi Vezy').catch(async error => { throw Error(error.message + ' ' + await page.locator('.toast').allTextContents()) })
  const popupPromise = context.waitForEvent('page')
  await dialog.getByText('Connect Zenodo').click()
  const popup = await popupPromise
  await popup.getByText('Authorize DraftMatter').click()
  await expect(popup.locator('body')).toContainText('Sandbox connected')
  await popup.close()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await dialog.getByText('Publish preprint').click()
  await expect(dialog.getByRole('alert')).toContainText('not ready', { timeout: 30000 })
  await dialog.getByText('Publish preprint').click()
  await expect(dialog.getByRole('status')).toContainText(doi)
  await expect(dialog.locator('details, input[type=checkbox]')).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 750 })
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.equal(creates, 1)
  assert.equal(publications, 1)
  assert.equal(files.get('paper.pdf').subarray(0, 5).toString(), '%PDF-')
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  for (const bytes of [files.get('paper.pdf'), localPdf]) {
    const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
    const pdf = await loading.promise
    let nextLine = 1
    let numberedPages = 0
    for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex++) {
      const pdfPage = await pdf.getPage(pageIndex)
      const { items } = await pdfPage.getTextContent()
      const links = await pdfPage.getAnnotations()
      if (bytes === files.get('paper.pdf')) {
        const height = pdfPage.view[3]
        assert.equal(items.some(item => item.str === String(pageIndex) && item.transform[5] > height - 50), pageIndex > 1)
        assert.equal(items.some(item => item.str?.includes('Rémi Vezy') && item.transform[5] > height - 50), pageIndex > 1)
        assert.ok(items.some(item => item.str?.includes(origin + '/' + doi) && item.transform[5] < 50))
        assert.ok(items.some(item => item.str === doi && item.transform[5] < 50))
        assert.ok(links.filter(link => link.url === origin + '/' + doi && link.rect[3] < 50).length >= 2, 'Footer links to the reader on every page')
      }
      if (pageIndex === 1 && bytes !== localPdf) {
        const urls = links.filter(link => link.rect[1] > 50).map(link => link.url)
        assert.ok(urls.filter(url => url === origin + '/' + doi).length >= 2, 'Logo and DOI link to the paper reader')
        assert.ok(items.some(item => item.str?.includes('Version 1')))
      }
      // Only the margin uses the small line-number font at this x coordinate.
      const labels = items.filter(item => /^\d+$/.test(item.str) && item.transform[4] < 68 && item.height < 9)
        .sort((a, b) => b.transform[5] - a.transform[5])
      if (labels.length) numberedPages++
      for (const label of labels) {
        assert.equal(Number(label.str), nextLine++)
        const row = items.filter(item => item.str?.trim() && item.transform[4] > 72 && Math.abs(item.transform[5] - label.transform[5]) < 8)
        assert.ok(row.length, 'Number should align with printed text')
        if (label.str === '1') assert.match(row.sort((a, b) => a.transform[4] - b.transform[4]).map(item => item.str).join(''), /Abstract/)
      }
    }
    assert.ok(numberedPages > 1 && nextLine > 50)
    await loading.destroy()
  }
  assert.match(files.get('paper.html'), /data:image\/svg\+xml;base64,/)
  assert.match(files.get('paper.html'), /10\.5072\/zenodo\.42/)
  assert.equal(metadata.related_identifiers[0].identifier, origin + '/' + doi)
  const previewUrl = sandbox + '/records/42/preview/paper.pdf'
  await expect(dialog.getByRole('link', {name: 'Open published PDF'})).toHaveAttribute('href', previewUrl)
  const publicTab = context.waitForEvent('page')
  await dialog.getByRole('link', { name: 'View Zenodo record' }).click()
  const notice = await publicTab
  await notice.getByRole('link', { name: 'Read this paper on DraftMatter' }).click()
  await expect(notice.frameLocator('iframe').getByRole('heading', { name: 'DraftMatter: make science reproducible and inspectable' }).first()).toBeVisible()
  await notice.close()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await expect(page.getByRole('link', {name: 'Open published PDF'})).toHaveAttribute('href', previewUrl)
  for (const id of [doi, '10.5072/zenodo.41']) {
    await page.goto(origin + '/' + id)
    await expect(page.frameLocator('iframe').getByRole('heading', { name: 'DraftMatter: make science reproducible and inspectable' }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open PDF', exact: true })).toHaveAttribute('href', previewUrl)
    await expect(page.getByText('Download PDF')).toHaveAttribute('href', sandbox + '/api/records/42/files/paper.pdf/content')
  }
})

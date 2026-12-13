import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium, expect } from '@playwright/test'
import { sandboxPublisher } from './publisher.mjs'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

async function checkResponsiveNumbers(page, root) {
  const document = root.locator('main')
  const numbers = document.locator('.print-line-start')
  await expect(numbers.first()).toHaveAttribute('data-print-line', '1')
  await expect(document.locator('h2 .print-line-start').first()).toHaveText('Abstract')
  await page.setViewportSize({ width: 1200, height: 900 })
  const checkLines = () => document.evaluate(main => {
    const p = [...main.querySelectorAll('.publication-source-line > p')]
      .filter(el => !el.querySelector('sup,sub,math')).sort((a,b) => b.textContent.length - a.textContent.length)[0]
    const labels = Array.from(main.querySelectorAll('.print-line-start'), el => Number(el.dataset.printLine))
    return {
      expected: Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)),
      actual: p.querySelectorAll('.print-line-start').length,
      continuous: labels.every((n, i) => n === i + 1),
      justified: getComputedStyle(p).textAlign === 'justify',
    }
  })
  await expect.poll(async () => {
    const { expected, actual, continuous, justified } = await checkLines()
    return expected > 1 && actual === expected && continuous && justified
  }).toBe(true)
  const wide = (await checkLines()).actual
  await page.setViewportSize({ width: 425, height: 800 })
  await expect.poll(async () => {
    const { expected, actual, continuous } = await checkLines()
    return actual > wide && actual === expected && continuous
  }).toBe(true)
}

test('example manuscript → delegated connection → sandbox deposit → DOI reader and backlink', async t => {
  const origin = 'http://127.0.0.1:4189'
  const sandbox = 'https://sandbox.zenodo.org'
  const doi = '10.5072/zenodo.42'
  const files = new Map()
  let serveLegacy = false
  let readerFailure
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
    if (path === '/api/records/655173') return Response.json({
      is_published: true, pids: { doi: { identifier: '10.5072/zenodo.655173' } },
      metadata: {title: 'Previous paper', creators: [{person_or_org: {name: 'Previous Author'}}]},
      parent: { id: '41' }, versions: { index: 1, is_latest: true }
    })
    assert.equal(init.headers.Authorization, 'Bearer fixture-token')
    if (path === '/api/records/42/draft') return Response.json({ pids: {} })
    if (path === '/api/records/42/draft/pids/doi') return Response.json({ pids: { doi: { identifier: doi } } })
    if (path === '/api/records/655173/versions' && init.method === 'POST') {
      creates++
      return Response.json({ id: '42', is_published: false, parent: { id: '41' }, versions: { index: 2 } })
    }
    if (path === '/api/deposit/depositions/42' && !init.method) return Response.json({
      id: 42, submitted: Boolean(publications), files: [], links: { bucket: sandbox + '/api/files/abcd' }
    })
    if (path.startsWith('/api/files/abcd/')) {
      const name = path.split('/').pop()
      if (name === 'project.zip') {
        const parts = []
        for await (const chunk of init.body) parts.push(chunk)
        files.set(name, Buffer.concat(parts))
      } else files.set(name, init.body)
    }
    else if (path.endsWith('/actions/publish')) publications++
    else if (init.method === 'PUT') metadata = JSON.parse(init.body).metadata
    return Response.json({ submitted: Boolean(publications), metadata })
  }
  const server = await createServer({ configFile: false, plugins: [react(), {
    name: 'sandbox-fixture', configureServer(vite) {
      vite.middlewares.use(sandboxPublisher({ localOrigin: origin, readerOrigin: origin, clientId: 'fixture', clientSecret: 'fixture', request: api }))
    },
  }], define: { 'import.meta.env.VITE_DM_ZENODO_SANDBOX': 'true' }, server: { host: '127.0.0.1', port: 4189, strictPort: true } })
  t.after(() => server.close())
  await server.listen()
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
    if (url.pathname.endsWith('/paper.html/content')) {
      let html = files.get('paper.html')
      if (serveLegacy) {
        // Early deposits only had source-paragraph labels and no layout module.
        html = html.replaceAll('class="publication-source-line"', 'class="publication-source-line" data-line="999"').replace(/<script type="module">[\s\S]*?<\/script>/g, '')
          .replace('</head>', '<style>.publication-source-line::before{content:attr(data-line)} main p{text-align:left}</style></head>')
      }
      return route.fulfill({ body: html, contentType: 'text/html' })
    }
    assert.match(url.pathname, /^\/api\/records\/4[12]$/)
    if (readerFailure === 'temporary') return route.fulfill({ status: 503, body: '' })
    if (readerFailure === 'unavailable') return route.fulfill({ status: 404, body: '' })
    if (readerFailure === 'missing') return route.fulfill({ json: { ...record(), files: [{ key: 'paper.pdf' }] } })
    if (readerFailure === 'oversized') return route.fulfill({ json: { ...record(), files: [{ key: 'paper.pdf' }, { key: 'paper.html', size: 25 * 1024 * 1024 }] } })
    if (readerFailure === 'no-link') return route.fulfill({ json: { ...record(), metadata: { ...metadata, related_identifiers: [] } } })
    return route.fulfill({ json: record() })
  })
  assert.equal((await context.request.get(origin + '/api/zenodo/callback?state=bad&code=no')).status(), 403)
  await page.goto(origin + '/demo')
  // Add a synthetic supplement to this tab only, beyond the old inline ZIP limit.
  await page.evaluate(async () => {
    const { inspectableExample } = await import('/src/builtInExamples.ts')
    inspectableExample.files.push({ path: 'data/large.csv', content: 'x'.repeat(17 * 1024 * 1024) })
  })
  const uploaded = []
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url().includes('/api/zenodo/uploads/')) {
      uploaded.push(request.url().split('/').pop())
    }
  })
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
  const headerAuthor = 'Rémi Vezy'
  await expect(dialog.locator('.zenodo-authors')).toHaveText(headerAuthor)
  const title = await dialog.getByRole('heading', { level: 3 }).innerText()
  assert.equal(title, 'DraftMatter: make science reproducible and inspectable')
  await expect(dialog.getByLabel('Publish the next version')).toBeChecked()
  await dialog.getByLabel('Create an independent deposit').check()
  await expect(dialog.getByLabel('Latest published version DOI')).toHaveCount(0)
  await dialog.getByLabel('Publish the next version').check()
  await expect(dialog.getByLabel('Latest published version DOI')).toHaveValue('10.5072/zenodo.655173')
  await expect(dialog.locator('.zenodo-previous')).toContainText('Previous paper')
  await expect(dialog.locator('.zenodo-previous')).toContainText('Previous Author')
  await dialog.getByLabel(/This is the paper I am updating to version 2/).check()
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
    await dialog.getByRole('button', {name:'Preview publication'}).click()
    const preview = page.frameLocator('iframe[title="Publication preview"]')
    await expect(preview.getByText('Preprint · Version 2')).toBeVisible()
    await expect(preview.getByText(/Provisional DOI/)).toBeVisible()
    const bounds = await page.locator('iframe[title="Publication preview"]').boundingBox()
    assert.ok(bounds.width > width * .8 && bounds.height > 540)
    await page.getByRole('button', {name:'Close preview'}).click()
  }
  const archiveRows = dialog.locator('.zenodo-file-list label')
  assert.ok(await archiveRows.count() >= 3)
  assert.equal(await dialog.locator('.zenodo-file-list input:not(:checked)').count(), 0)
  await expect(archiveRows.filter({hasText: 'data/outcomes.csv'})).toContainText('Mentioned in the manuscript')
  await archiveRows.filter({hasText: 'data/outcomes.csv'}).getByRole('checkbox').uncheck()
  await expect(dialog.getByRole('status')).toContainText('excluded')
  const popupPromise = context.waitForEvent('page')
  await dialog.getByText('Connect Zenodo').click()
  const popup = await popupPromise
  await popup.getByText('Authorize DraftMatter').click()
  await expect(popup.locator('body')).toContainText('Sandbox connected')
  await popup.close()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(dialog.getByText('Publish preprint')).toBeDisabled()
  await dialog.getByLabel(/Include pending suggestions/).check()
  await dialog.getByText('Publish preprint').click()
  await expect(dialog.getByRole('alert')).toContainText('not ready', { timeout: 30000 })
  await dialog.getByText('Publish preprint').click()
  await expect(dialog.locator('.zenodo-receipt')).toContainText(doi, { timeout: 30000 })
  await expect(dialog.locator('details, input[type=checkbox]')).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 750 })
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  const archive = files.get('project.zip')
  assert.equal(archive.readUInt32LE(0), 0x04034b50)
  assert.deepEqual(uploaded, ['1', '2', '3', '1', '2', '3'])
  assert.ok(archive.includes(Buffer.from('data/large.csv')))
  assert.ok(archive.length > 17 * 1024 * 1024)
  assert.ok(archive.includes(Buffer.from('Project.toml')))
  // Filenames also occur in manuscript text; inspect the central directory.
  const directory = archive.subarray(archive.readUInt32LE(archive.length - 6))
  assert.ok(!directory.includes(Buffer.from('data/outcomes.csv')))
  assert.ok(!archive.includes(Buffer.from('.draftmatter-reviews')))
  const wording = 'when cases that required help from the original authors were included'
  assert.ok(archive.includes(Buffer.from(wording)))
  assert.ok(files.get('paper.html').includes(wording))
  assert.equal(creates, 1)
  assert.equal(publications, 1)
  assert.deepEqual(metadata.creators, [{ name: headerAuthor, orcid: '0000-0002-0808-1461', affiliation: 'CIRAD, UMR AMAP, F-34398 Montpellier, France.; AMAP, Univ Montpellier, CIRAD, CNRS, INRAE, IRD, Montpellier, France.' }])
  assert.equal(metadata.title, title)
  assert.equal(files.get('paper.pdf').subarray(0, 5).toString(), '%PDF-')
  assert.match(files.get('paper.html'), /data:image\/svg\+xml;base64,/)
  assert.match(files.get('paper.html'), /10\.5072\/zenodo\.42/)
  const path = await mkdtemp(join(tmpdir(), 'draftmatter-zenodo-archived-html-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  const file = join(path, 'paper.html')
  await writeFile(file, files.get('paper.html'))
  const offline = await browser.newContext({ offline: true })
  const download = await offline.newPage()
  await download.goto(pathToFileURL(file).href)
  await checkResponsiveNumbers(download, download)
  await offline.close()
  assert.equal(metadata.related_identifiers[0].identifier, origin + '/' + doi)
  const previewUrl = sandbox + '/records/42/preview/paper.pdf'
  await expect(dialog.getByRole('link', {name: 'Open published PDF'})).toHaveAttribute('href', previewUrl)
  const publicTab = context.waitForEvent('page')
  await dialog.getByRole('link', { name: 'View Zenodo record' }).click()
  const notice = await publicTab
  await notice.getByRole('link', { name: 'Read this paper on DraftMatter' }).click()
  await expect(notice.frameLocator('iframe').getByRole('heading', { name: title, exact: true }).first()).toBeVisible()
  await notice.close()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await expect(page.getByRole('link', {name: 'Open published PDF'})).toHaveAttribute('href', previewUrl)
  await page.goto(origin + '/papers')
  await expect(page.getByText(/For example, 10.5281/)).toBeVisible()
  const search = page.getByLabel('Open a paper by DOI')
  await search.fill('10.5072/invalid')
  await page.getByRole('button', { name: 'Open paper' }).click()
  await expect(page.getByRole('alert')).toContainText('full Zenodo DOI')
  await expect(search).toHaveValue('10.5072/invalid')
  for (const [failure, message] of [
    ['unavailable', 'record is unavailable'], ['missing', 'no paper.html'], ['oversized', '24 MiB'],
    ['no-link', 'compatible DraftMatter preprint'], ['temporary', 'Try again in a moment']
  ]) {
    readerFailure = failure
    await page.goto(origin + '/' + doi)
    await expect(page.getByRole('alert')).toContainText(message)
    await expect(page.getByText('Zenodo Sandbox · Test deposit')).toBeVisible()
    await expect(page.getByRole('link', {name:'View Zenodo record'})).toHaveAttribute('href', sandbox + '/records/42')
    await expect(page.locator('iframe')).toHaveCount(0)
    if (failure === 'unavailable') {
      await page.getByRole('button', { name: 'Enter another DOI' }).click()
      await expect(search).toHaveValue(doi)
    }
  }
  readerFailure = undefined
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.frameLocator('iframe').getByRole('heading', { name: title, exact: true }).first()).toBeVisible()
  await expect(page.locator('iframe')).toHaveAttribute('sandbox', 'allow-same-origin')
  assert.ok(await page.locator('.reader-brand').evaluate(el => el.naturalWidth > 0 && el.src.startsWith('data:image/')))
  for (const id of [doi, '10.5072/zenodo.41', doi + '/']) {
    serveLegacy = id.endsWith('/')
    await page.goto(origin + '/' + id)
    const frame = page.frameLocator('iframe')
    await expect(frame.getByRole('heading', { name: title, exact: true }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open PDF', exact: true })).toHaveAttribute('href', previewUrl)
    await expect(page.getByText('Download PDF')).toHaveAttribute('href', sandbox + '/api/records/42/files/paper.pdf/content')
    assert.equal(await frame.locator('script').count(), 0)
    if (id === doi || serveLegacy) await checkResponsiveNumbers(page, frame)
    if (serveLegacy) assert.equal(await frame.locator('.publication-source-line').first().evaluate(el => getComputedStyle(el, '::before').content), 'none')
    const crossref = frame.locator('main a[href^="#fig-"]').first()
    const reference = await crossref.getAttribute('href')
    await crossref.click()
    assert.equal(await frame.locator(':focus').getAttribute('id'), reference.slice(1))
  }
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  for (const bytes of [files.get('paper.pdf'), localPdf]) {
    const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
    const pdf = await loading.promise
    let nextLine = 1
    let numberedPages = 0
    let text = ''
    for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex++) {
      const pdfPage = await pdf.getPage(pageIndex)
      const { items } = await pdfPage.getTextContent()
      text += items.filter(item => item.transform[4] > 68).map(item => item.str).join(' ')
      const links = await pdfPage.getAnnotations()
      if (bytes === files.get('paper.pdf')) {
        const height = pdfPage.view[3]
        assert.equal(items.some(item => item.str === String(pageIndex) && item.transform[5] > height - 50), pageIndex > 1)
        assert.equal(items.some(item => item.str?.includes(headerAuthor) && item.transform[5] > height - 50), pageIndex > 1)
        assert.ok(items.some(item => item.str?.includes(origin + '/' + doi) && item.transform[5] < 50))
        assert.ok(items.some(item => item.str === doi && item.transform[5] < 50))
        assert.ok(links.filter(link => link.url === origin + '/' + doi && link.rect[3] < 50).length >= 2, 'Footer links to the reader on every page')
      }
      if (pageIndex === 1 && bytes !== localPdf) {
        const urls = links.filter(link => link.rect[1] > 50).map(link => link.url)
        assert.ok(urls.filter(url => url === origin + '/' + doi).length >= 2, 'Logo and DOI link to the paper reader')
        assert.ok(items.some(item => item.str?.includes('Version 2')))
      }
      // Only the margin uses the small line-number font at this x coordinate.
      const labels = items.filter(item => /^\d+$/.test(item.str) && item.transform[4] < 68 && item.height < 9)
        .sort((a, b) => b.transform[5] - a.transform[5])
      if (labels.length) numberedPages++
      for (const label of labels) {
        assert.equal(Number(label.str), nextLine++, `${bytes === localPdf ? 'Ordinary' : 'Zenodo'} PDF, page ${pageIndex}, near line ${label.str}`)
        const row = items.filter(item => item.str?.trim() && item.transform[4] > 72 && Math.abs(item.transform[5] - label.transform[5]) < 8)
        assert.ok(row.length, 'Number should align with printed text')
        if (label.str === '1') assert.match(row.sort((a, b) => a.transform[4] - b.transform[4]).map(item => item.str).join(''), /Abstract/)
      }
    }
    assert.ok(numberedPages > 1 && nextLine > 50)
    assert.ok(text.replace(/[\s\u00ad-]+/g, '').includes(wording.replace(/\s+/g, '')), 'Confirmed wording must be present in PDF text')
    await loading.destroy()
  }
})

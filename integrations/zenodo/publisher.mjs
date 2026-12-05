// The sandbox and every authenticated request destination are fixed here.
import { createHash, randomBytes } from 'node:crypto'
import { numberPublicationLines } from '../../src/publicationPrintLines.ts'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const sandbox = 'https://sandbox.zenodo.org'
const doiPattern = /^10\.5072\/zenodo\.\d+$/
const nonce = () => randomBytes(32).toString('hex')
const digest = value => createHash('sha256').update(value).digest('hex')

const logo = readFileSync(new URL('../../public/draftmatter-pencil-lockup.svg', import.meta.url)).toString('base64')

function stampPreprint(html, { reader, doi }, version) {
  const masthead = `<div class="preprint-masthead">
    <a class="preprint-brand" href="${reader}"><img alt="Read this paper on DraftMatter" src="data:image/svg+xml;base64,${logo}"></a>
    <div class="preprint-details"><span>Preprint · Version ${version}</span><a href="${reader}">DOI ${doi}</a></div>
  </div>`
  const styles = `.preprint-masthead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1.5rem;padding-bottom:.8rem;margin-bottom:1.6rem;border-bottom:1px solid var(--line);break-inside:avoid;break-after:avoid}
    .preprint-brand img{display:block;width:9rem;height:auto}
    .preprint-details{display:flex;flex-wrap:wrap;align-items:baseline;gap:.25rem 1rem;font: .8rem/1.5 system-ui,sans-serif;color:var(--muted)}
    .preprint-details a{color:var(--accent);text-decoration:underline;text-underline-offset:.18em}`
  return html.replace('</style>', styles + '</style>').replace('<header>', '<header>' + masthead)
}

async function renderPdf(html, { reader, doi }, authors) {
  const byline = authors.length === 1 ? authors[0] : authors[0] + ' et al.'
  const row = 'width:100%;margin:0 16mm;display:flex;align-items:baseline;justify-content:space-between;gap:1em;font:8pt/1.3 sans-serif;color:#596960'
  const rule = '.5pt solid #d5ddd7'
  const footerTemplate = `<div style="${row};margin-bottom:4mm;border-top:${rule};padding-top:1mm"><span>DraftMatter · <a style="color:inherit;text-decoration:none" href="${reader}">${reader}</a></span><a style="color:inherit" href="${reader}">${doi}</a></div>`
  const browser = await chromium.launch({ chromiumSandbox: true })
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
  } finally { await browser.close() }
}

export function sandboxPublisher({ localOrigin, readerOrigin, clientId, clientSecret, resumeDraftId, request = fetch, pdf = renderPdf }) {
  if (new URL(localOrigin).hostname !== '127.0.0.1') throw Error('Run the sandbox publisher on loopback.')
  if (readerOrigin !== localOrigin && (new URL(readerOrigin).protocol !== 'https:' || new URL(readerOrigin).origin !== readerOrigin)) throw Error('Expected an HTTPS public reader origin.')
  const sessions = new Map()
  const redirect = localOrigin + '/api/zenodo/callback'
  async function api(token, path, init = {}) {
    const response = await request(sandbox + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { ...init.headers, Authorization: 'Bearer ' + token, 'User-Agent': 'DraftMatter-Sandbox/1.0 (+https://draftmatter.eu)' } })
    if (!response.ok) throw Error('Zenodo sandbox returned HTTP ' + response.status + '.')
    return response.json()
  }
  async function publish(session, paper) {
    const { html, title, authors } = paper
    if (typeof html !== 'string' || !html.startsWith('<!doctype html>') || !html.includes('</header>') ||
        typeof title !== 'string' || !title.trim() || !Array.isArray(authors) || !authors.length ||
        authors.some(a => typeof a !== 'string' || !a.trim())) throw Error('Missing publication title, authors or HTML.')
    const key = digest(JSON.stringify([html, title, authors]))
    let job = session.jobs.get(key)
    const token = session.token
    if (!job) {
      // A sandbox record is public. Catch missing DNS and broken SPA rewrites
      // before creating any deposit or uploading the author's files.
      if (readerOrigin !== localOrigin && paper.allowOfflineReader !== true) {
        const probe = await request(readerOrigin + '/10.5072/zenodo.0', { redirect: 'error', signal: AbortSignal.timeout(10000) }).catch(() => undefined)
        if (!probe?.ok || !(await probe.text()).includes('name="draftmatter-paper-reader"')) {
          throw Error('The public DraftMatter reader is unavailable. The return link will work once the reader is online.')
        }
      }
      const resume = resumeDraftId && /^\d+$/.test(String(resumeDraftId))
      const draft = resume
        ? await api(token, '/api/deposit/depositions/' + resumeDraftId)
        : await api(token, '/api/deposit/depositions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      if (resume && (draft.submitted || draft.metadata?.title || draft.files?.length)) throw Error('Only an empty unpublished draft can be resumed.')
      const bucket = new URL(draft.links.bucket)
      if (!Number.isSafeInteger(draft.id) || bucket.origin !== sandbox || !/^\/api\/files\/[\da-f-]+\/?$/i.test(bucket.pathname)) throw Error('Unexpected Zenodo draft metadata.')
      job = { path: '/api/deposit/depositions/' + draft.id, bucket: bucket.pathname.replace(/\/$/, ''), id: draft.id }
      session.jobs.set(key, job)
      resumeDraftId = undefined
    }
    if (!job.doi) {
      // The legacy deposition API can report a production prefix on Sandbox.
      // Reserve through the native records API and use its actual identifier.
      const nativePath = '/api/records/' + job.id + '/draft'
      let native = await api(token, nativePath)
      if (!native.pids?.doi?.identifier && !doiPattern.test(native.doi || '')) native = await api(token, nativePath + '/pids/doi', { method: 'POST' })
      const doi = native.pids?.doi?.identifier || native.doi
      if (!doiPattern.test(doi || '')) throw Error('Zenodo has not confirmed the sandbox DOI for draft ' + job.id + '.')
      job.doi = doi
    }
    const reader = readerOrigin + '/' + job.doi
    const result = { reader, doi: job.doi, record: sandbox + '/records/' + job.id }
    if (job.done) return result
    const current = await api(token, job.path)
    if (!current.submitted) {
      const related = { identifier: reader, relation: 'isVariantFormOf', scheme: 'url' }
      const metadata = { title, creators: authors.map(name => ({ name })), upload_type: 'publication', publication_type: 'preprint', version: '1',
        description: '<p>DraftMatter sandbox preprint. <a href="' + reader + '">Read this paper on DraftMatter</a>.</p>',
        access_right: 'open', license: 'cc-by-4.0', related_identifiers: [related] }
      await api(token, job.path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ metadata }) })
      const stamped = stampPreprint(html, result, metadata.version)
      const bytes = await pdf(stamped, result, authors)
      for (const [file, body] of [['paper.html', stamped], ['paper.pdf', bytes]]) {
        await api(token, job.bucket + '/' + file, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body })
      }
      await api(token, job.path + '/actions/publish', { method: 'POST' })
    }
    const publicRecord = await request(sandbox + '/api/records/' + job.id, { signal: AbortSignal.timeout(15000) })
    if (!publicRecord.ok) throw Error('Public record is not ready yet. Retry to check the same deposit.')
    const record = await publicRecord.json()
    if (record.doi !== job.doi || !record.metadata?.related_identifiers?.some(r => r.identifier === reader)
        || !['paper.html','paper.pdf'].every(name => record.files?.some(f => f.key === name))) throw Error('Public files or return link could not be verified.')
    job.done = true
    return result
  }

  return async function middleware(req, res, next) {
    const url = new URL(req.url, localOrigin)
    if (!url.pathname.startsWith('/api/zenodo/')) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (req.headers.host !== new URL(localOrigin).host || (req.method === 'POST' && req.headers.origin !== localOrigin)) return send(403, { error: 'Unexpected request origin.' })
    const cookie = (req.headers.cookie || '').match(/(?:^|; )dm_zenodo=([a-f0-9]{64})(?:;|$)/)?.[1]
    for (const [id, item] of sessions) if (item.expires < Date.now() && !item.busy) sessions.delete(id)
    let session = sessions.get(cookie)
    try {
      if (url.pathname === '/api/zenodo/status' && req.method === 'GET') return send(200, { connected: Boolean(session?.token) })
      if (url.pathname === '/api/zenodo/connect' && req.method === 'POST') {
        if (!clientId || !clientSecret) return send(503, { error: 'Configure the Zenodo Sandbox OAuth application first.' })
        if (!session) {
          const id = nonce()
          session = { jobs: new Map(), expires: Date.now() + 8 * 3600000 }
          sessions.set(id, session)
          res.setHeader('Set-Cookie', 'dm_zenodo=' + id + '; HttpOnly; SameSite=Lax; Path=/api/zenodo; Max-Age=28800')
        }
        session.state = nonce()
        session.stateUntil = Date.now() + 600000
        const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: 'deposit:write deposit:actions', state: session.state })
        res.writeHead(303, { Location: sandbox + '/oauth/authorize?' + params }); return res.end()
      }
      if (url.pathname === '/api/zenodo/callback' && req.method === 'GET') {
        if (!session?.state || session.stateUntil < Date.now() || url.searchParams.get('state') !== session.state) return send(403, { error: 'Authorization expired. Connect again.' })
        delete session.state
        const code = url.searchParams.get('code')
        if (!code) return send(400, { error: 'Connection cancelled. Close this tab to return to the paper.' })
        const response = await request(sandbox + '/oauth/token', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
          body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, code }) })
        if (!response.ok) throw Error('Zenodo authorization failed.')
        const { access_token } = await response.json()
        if (!access_token) throw Error('Missing Zenodo authorization.')
        session.token = access_token
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Zenodo Sandbox connected. Close this tab to return to the paper.')
      }
      if (url.pathname !== '/api/zenodo/publish' || req.method !== 'POST') return send(404, {})
      if (!session?.token) return send(401, { error: 'Connect Zenodo Sandbox first.' })
      if (session.busy) return send(409, { error: 'A publication is already in progress.' })
      session.busy = true
      try {
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 24 * 1024 * 1024) return send(413, { error: 'Paper exceeds the sandbox limit.' })
          chunks.push(chunk)
        }
        return send(200, await publish(session, JSON.parse(Buffer.concat(chunks).toString())))
      } finally { session.busy = false }
    } catch (error) {
      return send(502, { error: error instanceof SyntaxError ? 'Invalid publication data.' : error.message })
    }
  }
}

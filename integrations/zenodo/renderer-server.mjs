import http from 'node:http'
import { renderPdf, stampPreprint } from './render.mjs'
import { passiveManuscript } from './passive-html.mjs'

// The only consumer is the collaboration service on a private bridge.
// This process receives manuscript content but no provider tokens or database credentials.
const limit = 24 * 1024 * 1024
const readerOrigin = process.env.DM_PAPERS_ORIGIN || 'https://papers.draftmatter.eu'
const readerUrl = new URL(readerOrigin)
if (readerUrl.protocol !== 'https:' || readerUrl.origin !== readerOrigin) throw Error('Expected a canonical HTTPS reader origin.')
let busy = false
const service = http.createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
  const fail = status => { res.writeHead(status, { Connection: 'close' }); res.end() }
  if (req.url !== '/render' || req.method !== 'POST') return fail(404)
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(415)
  if (busy) return fail(503)
  busy = true
  try {
    let size = 0
    const chunks = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) return fail(413)
      chunks.push(chunk)
    }
    let input
    try { input = JSON.parse(Buffer.concat(chunks).toString()) } catch { return fail(400) }
    if (!input || typeof input.html !== 'string' || !input.html.startsWith('<!doctype html>') ||
        !Array.isArray(input.authors) || !input.authors.length || input.authors.length > 100 ||
        input.authors.some(name => typeof name !== 'string' || !name.trim() || name.length > 300) ||
        typeof input.doi !== 'string' || !/^10\.(5072|5281)\/zenodo\.\d+$/.test(input.doi) ||
        typeof input.version !== 'string' || !/^[1-9]\d{0,14}$/.test(input.version) ||
        input.reader !== readerOrigin + '/' + input.doi) return fail(400)
    const html = stampPreprint(passiveManuscript(input.html), input, input.version)
    const bytes = await renderPdf(html, input, input.authors)
    if (bytes.length > limit) return fail(413)
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ html, pdf: bytes.toString('base64') }))
  } catch { if (!res.headersSent) fail(422); else res.destroy() }
  finally { busy = false }
})
service.listen(4175, process.env.DM_RENDER_BIND || '127.0.0.1')

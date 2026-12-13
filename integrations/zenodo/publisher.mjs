import { createDeposit, previousPublication, PublicationInputError } from './deposit.mjs'
// The sandbox and every authenticated request destination are fixed here.
import { randomBytes } from 'node:crypto'
import { stampPreprint, renderPdf } from './render.mjs'
import { discardUpload, localUpload } from './local-upload.mjs'
import { passiveManuscript } from './passive-html.mjs'

const sandbox = 'https://sandbox.zenodo.org'
const nonce = () => randomBytes(32).toString('hex')

export function sandboxPublisher({ localOrigin, readerOrigin, clientId, clientSecret, resumeDraftId, request = fetch, pdf = renderPdf }) {
  if (new URL(localOrigin).hostname !== '127.0.0.1') throw Error('Run the sandbox publisher on loopback.')
  if (readerOrigin !== localOrigin && (new URL(readerOrigin).protocol !== 'https:' || new URL(readerOrigin).origin !== readerOrigin)) throw Error('Expected an HTTPS public reader origin.')
  const sessions = new Map()
  const redirect = localOrigin + '/api/zenodo/callback'
  const deposit = createDeposit({ readerOrigin, localOrigin, request, artifacts: async (paper, result, version) => {
    const html = stampPreprint(passiveManuscript(paper.html), result, version)
    return { html, pdf: await pdf(html, result, paper.authors) }
  } })
  async function publish(session, paper) {
    const staged = paper?.projectUploadId !== undefined
    if (staged && (!session.upload || session.upload.id !== paper.projectUploadId || paper.projectArchive !== undefined))
      throw new PublicationInputError('Unknown project upload.')
    const stagedArchive = staged ? await session.upload.prepare() : undefined
    const publication = await deposit({ token: session.token, paper, stagedArchive, load: key => session.jobs.get(key),
      save: (key, job) => { session.jobs.set(key, job); resumeDraftId = undefined },
      resumeDraftId, allowOfflineReader: paper.allowOfflineReader === true })
    if (staged) await discardUpload(session)
    return publication
  }

  return async function middleware(req, res, next) {
    const url = new URL(req.url, localOrigin)
    if (!url.pathname.startsWith('/api/zenodo/')) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    if (req.headers.host !== new URL(localOrigin).host || (req.method !== 'GET' && req.headers.origin !== localOrigin)) return send(403, { error: 'Unexpected request origin.' })
    const cookie = (req.headers.cookie || '').match(/(?:^|; )dm_zenodo=([a-f0-9]{64})(?:;|$)/)?.[1]
    for (const [id, item] of sessions) if (item.expires < Date.now() && !item.busy) { sessions.delete(id); await discardUpload(item) }
    let session = sessions.get(cookie)
    try {
      if (url.pathname === '/api/zenodo/status' && req.method === 'GET') return send(200, { connected: Boolean(session?.token) })
      if (url.pathname === '/api/zenodo/previous' && req.method === 'GET')
        return send(200, await previousPublication({ doi: url.searchParams.get('doi'), request }))
      if (session?.busy) return send(409, { error: 'A publication is already in progress.' })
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
        await discardUpload(session)
        session.token = access_token
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Zenodo Sandbox connected. Close this tab to return to the paper.')
      }
      const uploading = url.pathname.startsWith('/api/zenodo/uploads')
      if (!uploading && (url.pathname !== '/api/zenodo/publish' || req.method !== 'POST')) return send(404, {})
      if (!session?.token) return send(401, { error: 'Connect Zenodo Sandbox first.' })
      session.busy = true
      try {
        if (uploading) return await localUpload(session, req, url.pathname, send)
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
      const badInput = error instanceof PublicationInputError || error instanceof SyntaxError
      return send(badInput ? 400 : 502, { error: error instanceof SyntaxError ? 'Invalid publication data.' : error.message })
    }
  }
}

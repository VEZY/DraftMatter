import { createHash, randomBytes } from 'node:crypto'
import { open, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PublicationInputError } from './deposit.mjs'

// The loopback OAuth test server has no database or object store. Keep only a
// private, unlinked file handle per session, so even a crash releases the ZIP.
const partSize = 8 * 1024 * 1024
const maximum = 1_000_000_000 + 2 * 1024 * 1024
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function body(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new PublicationInputError('Upload request too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function start(size) {
  if (!Number.isSafeInteger(size) || size < 4 || size > maximum) throw new PublicationInputError('Invalid ZIP size.')
  const path = join(tmpdir(), 'dm-zenodo-' + randomBytes(32).toString('hex'))
  const handle = await open(path, 'wx+', 0o600)
  try { await unlink(path) } catch (error) { await handle.close(); throw error }
  const id = randomBytes(32).toString('hex')
  const hashes = []
  const length = index => Math.min(size - index * partSize, partSize)
  async function* read() {
    for (const [index, hash] of hashes.entries()) {
      const bytes = Buffer.alloc(length(index))
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, index * partSize)
      if (bytesRead !== bytes.length || sha256(bytes) !== hash) throw new PublicationInputError('The ZIP changed. Retry the upload.')
      yield bytes
    }
  }
  return {
    id,
    close: () => handle.close(),
    async put(req, index) {
      if (index < 0 || index > hashes.length || length(index) < 1 ||
          req.headers['content-type'] !== 'application/octet-stream') throw new PublicationInputError('Invalid ZIP part.')
      const bytes = await body(req, length(index))
      const hash = sha256(bytes)
      if (bytes.length !== length(index) || req.headers['x-draftmatter-sha256'] !== hash ||
          (index === 0 && bytes.readUInt32LE(0) !== 0x04034b50) ||
          (index < hashes.length && hashes[index] !== hash)) throw new PublicationInputError('Invalid ZIP part.')
      if (index < hashes.length) return
      const { bytesWritten } = await handle.write(bytes, 0, bytes.length, index * partSize)
      if (bytesWritten !== bytes.length) throw Error('Could not save ZIP part.')
      hashes.push(hash)
    },
    async prepare() {
      if (hashes.length !== Math.ceil(size / partSize)) throw new PublicationInputError('Incomplete ZIP upload.')
      const digest = createHash('sha256')
      for await (const bytes of read()) digest.update(bytes)
      return { id, size, sha256: digest.digest('hex'), open: read }
    },
  }
}

export async function discardUpload(session) {
  const upload = session.upload
  if (!upload) return
  delete session.upload
  clearTimeout(upload.expiry)
  await upload.close()
}

export async function localUpload(session, req, pathname, send) {
  if (pathname === '/api/zenodo/uploads' && req.method === 'POST') {
    const { size } = JSON.parse((await body(req, 1024)).toString())
    // A previous tab may have closed without sending DELETE. The session
    // lock prevents replacing an in-flight write or publish request.
    const next = await start(size)
    try { await discardUpload(session) } catch (error) { await next.close(); throw error }
    session.upload = next
  } else {
    const route = pathname.match(/^\/api\/zenodo\/uploads\/([a-f0-9]{64})(?:\/parts\/([1-9]\d{0,2}))?$/)
    if (!route || route[1] !== session.upload?.id) return send(404, { error: 'Unknown project upload.' })
    if (!route[2] && req.method === 'DELETE') {
      await discardUpload(session)
      return send(200, {})
    }
    if (req.method !== 'PUT' || !route[2]) return send(404, {})
    await session.upload.put(req, Number(route[2]) - 1)
  }
  const upload = session.upload
  clearTimeout(upload.expiry)
  upload.expiry = setTimeout(function expire() {
    if (session.upload !== upload) return
    if (session.busy) upload.expiry = setTimeout(expire, 60_000).unref()
    else void discardUpload(session).catch(() => {})
  }, 3600_000).unref()
  return send(200, { id: upload.id })
}

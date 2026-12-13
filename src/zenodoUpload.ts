import { projectFilePartHash } from './collaboration/projectFileClient'
import { PROJECT_FILE_CHUNK_BYTES } from './collaboration/projectFiles'
import { CollaborationServiceError, type CollaborationServiceClient, type PublishedPreprint } from './collaboration/serviceClient'
import { bytesToBase64 } from './sharedEditor/projectResources'
import { archiveSizeProblem, publicationFileChunks, type PreparedPublicationFile } from './zenodoProjectFiles'
import { crc32, storedZipLayout } from './zipArchive'

type Publication = Omit<Parameters<CollaborationServiceClient['publishPreprint']>[0], 'projectArchive' | 'projectUploadId'> & { allowOfflineReader?: boolean }
export type DepositProgress = { phase: 'checking' | 'uploading' | 'publishing'; completed: number; total: number }
type Progress = (progress: DepositProgress) => void
const requestLimit = 24 * 1024 * 1024
const idLength = 64
export const requestSizeWarning = 'The manuscript HTML and metadata exceed 24 MiB. Reduce the size of embedded figures.'

export function publicationRequestSize(publication: Publication, hasProject: boolean) {
  const size = new TextEncoder().encode(JSON.stringify(publication)).length
  return { size, tooLarge: size + (hasProject ? ',"projectUploadId":""'.length + idLength : 0) > requestLimit }
}

// Complete the credential scan before sending even the first part. The CRC in
// each local header also keeps these archives byte-identical to earlier exports.
async function inspectArchive(files: PreparedPublicationFile[], includePending: boolean, signal: AbortSignal, progress: Progress) {
  if (!includePending && files.some(file => file.pending)) throw Error('Confirm the pending suggestions before publishing.')
  const problem = archiveSizeProblem(files)
  if (problem) throw Error(problem)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  const entries: { file: PreparedPublicationFile; path: string; size: number; crc: number; cached?: Uint8Array[]; hashes: string[] }[] = []
  let completed = 0
  let cacheRemaining = PROJECT_FILE_CHUNK_BYTES
  progress({ phase: 'checking', completed, total })
  for (const file of files) {
    const hashes: string[] = []
    const cached: Uint8Array[] | undefined = file.size <= cacheRemaining ? [] : undefined
    if (cached) cacheRemaining -= file.size
    let crc = 0, tail = ''
    const decoder = new TextDecoder('latin1')
    for await (const chunk of publicationFileChunks(file, signal)) {
      // Recognize a token or a review marker split across a read boundary.
      const text = tail + decoder.decode(chunk)
      if (/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:ghp_[A-Za-z0-9]{36}|AKIA[A-Z0-9]{16})\b/.test(text)) {
        throw Error('A possible private key or access credential was detected in ' + file.path + '. Remove the credential or deselect this file before publishing.')
      }
      if (file.checkReviewMarkers && /draftmatter-reviews|\.dm-anchor/.test(text)) {
        throw Error('Cannot safely remove review markup from ' + file.path + '. Save a clean copy or deselect it before publishing.')
      }
      tail = text.slice(-256)
      crc = crc32(chunk, crc)
      if (cached) cached.push(chunk.slice())
      else hashes.push(await projectFilePartHash(chunk))
      completed += chunk.length
      progress({ phase: 'checking', completed, total })
    }
    entries.push({ file, path: file.path, size: file.size, crc, cached, hashes })
  }
  const layout = storedZipLayout(entries)
  async function* bytes() {
    for (const [index, entry] of entries.entries()) {
      signal.throwIfAborted()
      yield layout.headers[index]
      if (entry.cached) yield* entry.cached
      else {
        let part = 0
        for await (const chunk of publicationFileChunks(entry.file, signal)) {
          if (await projectFilePartHash(chunk) !== entry.hashes[part++]) {
            throw Error('File changed. Reopen the publication dialog: ' + entry.path)
          }
          yield chunk
        }
      }
    }
    yield* layout.directory
  }
  return { size: layout.size, bytes }
}

async function* archiveParts(archive: Awaited<ReturnType<typeof inspectArchive>>) {
  let remaining = archive.size
  let part = new Uint8Array(Math.min(remaining, PROJECT_FILE_CHUNK_BYTES))
  let used = 0
  for await (const block of archive.bytes()) {
    let offset = 0
    while (offset < block.length) {
      if (!remaining) throw Error('Unexpected project archive size.')
      const count = Math.min(block.length - offset, part.length - used)
      part.set(block.subarray(offset, offset + count), used)
      used += count
      offset += count
      if (used === part.length) {
        yield part
        remaining -= used
        used = 0
        part = new Uint8Array(Math.min(remaining, PROJECT_FILE_CHUNK_BYTES))
      }
    }
  }
  if (remaining) throw Error('Incomplete project archive.')
}

async function sandboxRequest(path: string, init: RequestInit) {
  const response = await fetch('/api/zenodo' + path, { ...init, redirect: 'error' })
  if (!response.ok) {
    const payload = await response.json().catch(() => undefined)
    throw new CollaborationServiceError('sandbox-failure', payload?.error ?? 'Sandbox request failed.', response.status)
  }
  return response
}

function waitForRetry(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const stop = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, delay)
    signal.addEventListener('abort', stop, { once: true })
  })
}

export async function publishWithProject(client: CollaborationServiceClient | undefined, publication: Publication,
  files: PreparedPublicationFile[], includePending: boolean, signal: AbortSignal, progress: Progress): Promise<PublishedPreprint> {
  const request = (path: string, init: RequestInit) => client
    ? client.authenticatedFetch('/api/account/zenodo' + path, init) : sandboxRequest(path, init)
  const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const { size, tooLarge } = publicationRequestSize(publication, files.length > 0)
  if (tooLarge) throw Error(requestSizeWarning)
  const submit = async (archive: { projectUploadId?: string; projectArchive?: string }) => {
    signal.throwIfAborted()
    progress({ phase: 'publishing', completed: 0, total: 0 })
    // Once the final request starts, cancellation cannot guarantee non-publication.
    const paper = { ...publication, ...archive }
    return client ? client.publishPreprint(paper) : (await sandboxRequest('/publish', json(paper))).json()
  }
  if (!files.length) return submit({})
  const archive = await inspectArchive(files, includePending, signal, progress)
  signal.throwIfAborted()
  // Keep the one-request protocol for small papers when it fits, including
  // connections to servers that have not yet upgraded to staged uploads.
  if (archive.size <= PROJECT_FILE_CHUNK_BYTES && size + ',"projectArchive":""'.length + 4 * Math.ceil(archive.size / 3) <= requestLimit) {
    const { value } = await archiveParts(archive).next()
    if (!value) throw Error('Missing project archive.')
    return submit({ projectArchive: bytesToBase64(value) })
  }
  const start = await request('/uploads', { ...json({ size: archive.size }), signal })
  const { id } = await start.json()
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw Error('The publication upload could not be started.')
  const path = '/uploads/' + id
  try {
    let completed = 0, number = 0
    progress({ phase: 'uploading', completed, total: archive.size })
    for await (const part of archiveParts(archive)) {
      const partPath = path + '/parts/' + ++number
      const headers = { 'content-type': 'application/octet-stream', 'x-draftmatter-sha256': await projectFilePartHash(part) }
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        try {
          await request(partPath, { method: 'PUT', body: part, headers, signal })
          break
        } catch (reason) {
          const transient = reason instanceof TypeError || reason instanceof CollaborationServiceError && [408, 429, 500, 502, 503, 504].includes(reason.status)
          if (signal.aborted || !transient || attempt >= 2) throw reason
          await waitForRetry(1000 * (attempt + 1), signal)
        }
      }
      completed += part.byteLength
      progress({ phase: 'uploading', completed, total: archive.size })
    }
    return await submit({ projectUploadId: id })
  } catch (reason) {
    // Cleanup uses a fresh signal. The server also expires abandoned uploads.
    await request(path, { method: 'DELETE', signal: AbortSignal.timeout(5000) }).catch(() => undefined)
    throw reason
  }
}

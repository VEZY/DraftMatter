import { createHash } from 'node:crypto'
import { normalizePublicationOrcid } from '../../src/publicationOrcid.mjs'

export class PublicationInputError extends Error {}

function publicationCreators(authors) {
  if (!Array.isArray(authors) || !authors.length || authors.length > 100)
    throw new PublicationInputError('Provide the manuscript author list.')
  return authors.map((author) => {
    // Older clients send display names. A saved manuscript can also omit ORCID or affiliations.
    const { name, orcid, affiliations = [] } = typeof author === 'string' ? { name: author } : author ?? {}
    if (typeof name !== 'string' || !name.trim() || name.length > 300)
      throw new PublicationInputError('Each manuscript author needs a name.')
    if (!Array.isArray(affiliations) || affiliations.length > 100 ||
        affiliations.some((entry) => typeof entry !== 'string' || entry.length > 1000))
      throw new PublicationInputError('Invalid affiliations for ' + name + '.')
    const affiliation = [...new Set(affiliations.map(entry => entry.trim()).filter(Boolean))].join('; ')
    let identifier
    if (orcid != null) {
      try { identifier = normalizePublicationOrcid(orcid) }
      catch { throw new PublicationInputError('Check the ORCID for ' + name + ' before publishing.') }
    }
    return { name: name.trim(), ...(identifier && { orcid: identifier }), ...(affiliation && { affiliation }) }
  })
}

export class DepositError extends Error {
  constructor(status) {
    super('Zenodo returned HTTP ' + status + '.')
    this.status = status
  }
}

export class ReaderUnavailable extends Error {
  constructor() {
    super('The public DraftMatter reader is unavailable. Try again when the reader is online.')
  }
}

function versionSeries(previous, doi) {
  if (!previous?.is_published || previous.pids?.doi?.identifier !== doi || !previous.versions?.is_latest)
    throw new PublicationInputError('Enter the DOI of the latest published version.')
  const series = previous.parent?.id
  const version = previous.versions.index + 1
  if (!/^\d+$/.test(String(series)) || !Number.isSafeInteger(version) || version < 2)
    throw new PublicationInputError('Cannot identify the version series.')
  return { series, version }
}

// This lookup only reads public metadata. Never forward either account's credentials.
export async function previousPublication({ production = false, doi, request = fetch }) {
  const prefix = production ? '10.5281/zenodo.' : '10.5072/zenodo.'
  if (typeof doi !== 'string' || !doi.startsWith(prefix) || !/^\d{1,20}$/.test(doi.slice(prefix.length)))
    throw new PublicationInputError('Choose a version DOI from this Zenodo environment.')
  const provider = production ? 'https://zenodo.org' : 'https://sandbox.zenodo.org'
  const response = await request(provider + '/api/records/' + doi.slice(prefix.length), {
    headers: { Accept: 'application/vnd.inveniordm.v1+json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15000)
  })
  if (response.status === 404) throw new PublicationInputError('No published record found. Check the version DOI.')
  if (!response.ok) throw new DepositError(response.status)
  const record = await response.json()
  const { version } = versionSeries(record, doi)
  const { title, creators } = record.metadata ?? {}
  const authors = Array.isArray(creators) ? creators.map(creator => creator?.person_or_org?.name ?? creator?.name) : []
  if (typeof title !== 'string' || !title.trim() || !authors.length || authors.some(name => typeof name !== 'string' || !name.trim()))
    throw new PublicationInputError('Cannot verify the title and authors of the previous version.')
  return { doi, title, authors, version: version - 1 }
}

export function createDeposit({ production = false, readerOrigin, localOrigin, request = fetch, artifacts }) {
  const provider = production ? 'https://zenodo.org' : 'https://sandbox.zenodo.org'
  const prefix = production ? '10.5281' : '10.5072'
  const doiPattern = production ? /^10\.5281\/zenodo\.\d+$/ : /^10\.5072\/zenodo\.\d+$/
  const digest = (value) => createHash('sha256').update(value).digest('hex')
  async function api(token, path, init = {}) {
    const response = await request(provider + path, {
      ...init,
      redirect: 'error',
      signal: init.signal ?? AbortSignal.timeout(60000),
      headers: {
        ...init.headers,
        Authorization: 'Bearer ' + token,
        'User-Agent': 'DraftMatter/1.0 (+https://draftmatter.eu)'
      }
    })
    if (!response.ok) throw new DepositError(response.status)
    return response.json()
  }
  return async function publish({ token, paper, stagedArchive, load, save, resumeDraftId, allowOfflineReader = false }) {
    const { html, title, authors } = paper ?? {}
    if (typeof html !== 'string' || !html.startsWith('<!doctype html>') || !html.includes('</header>') ||
        typeof title !== 'string' || !title.trim() || title.length > 2000)
      throw new PublicationInputError('Provide the manuscript HTML and title.')
    const creators = publicationCreators(authors)
    const displayNames = creators.map(creator => creator.name)
    // Keep the original key for papers having only display names.
    const authorKey = creators.some(creator => creator.orcid || creator.affiliation) ? creators : displayNames
    const inputs = [html, title, authorKey]
    let archive
    if (paper.projectUploadId !== undefined || stagedArchive !== undefined) {
      if (paper.projectArchive !== undefined || !stagedArchive || typeof paper.projectUploadId !== 'string' ||
          !paper.projectUploadId || paper.projectUploadId !== stagedArchive.id || !/^[a-f0-9]{64}$/.test(stagedArchive.sha256) ||
          !Number.isSafeInteger(stagedArchive.size) || stagedArchive.size < 4 || stagedArchive.size > 1_000_000_000 + 2 * 1024 * 1024)
        throw new PublicationInputError('Invalid staged project archive.')
      inputs.push(stagedArchive.sha256)
    } else if (paper.projectArchive !== undefined) {
      if (typeof paper.projectArchive !== 'string' || paper.projectArchive.length > 23 * 1024 * 1024)
        throw new PublicationInputError('Invalid project archive.')
      archive = Buffer.from(paper.projectArchive, 'base64')
      if (archive.toString('base64') !== paper.projectArchive || archive.length < 4 || archive.readUInt32LE(0) !== 0x04034b50)
        throw new PublicationInputError('Invalid ZIP archive.')
      inputs.push(digest(archive))
    }
    const parent = paper.previousVersionDoi
    const independent = paper.independentFromDoi
    if ((parent !== undefined && !doiPattern.test(parent)) ||
        (independent !== undefined && !doiPattern.test(independent)) || (parent && independent))
      throw new PublicationInputError('Choose a version DOI from this Zenodo environment.')
    if (parent) inputs.push(['next-version', parent])
    if (independent) inputs.push(['independent-deposit', independent])
    const key = digest(JSON.stringify(inputs))
    let job = await load(key)
    // A resumed draft has the same public backlink requirement as a new one.
    if (!job?.done && readerOrigin !== localOrigin && !allowOfflineReader) {
      const probe = await request(readerOrigin + '/' + prefix + '/zenodo.0', {
        redirect: 'error',
        signal: AbortSignal.timeout(10000)
      }).catch(() => undefined)
      if (!probe?.ok || !(await probe.text()).includes('name="draftmatter-paper-reader"')) throw new ReaderUnavailable()
    }
    if (!job && parent) {
      const path = '/api/records/' + parent.split('.').pop()
      const native = { headers: { Accept: 'application/vnd.inveniordm.v1+json' } }
      const previous = await api(token, path, native)
      const { series, version } = versionSeries(previous, parent)
      const created = await api(token, path + '/versions', { ...native, method: 'POST' })
      if (!/^\d+$/.test(String(created.id)) || String(created.parent?.id) !== String(series) ||
          created.is_published || created.versions?.index !== version)
        throw Error('Zenodo returned an unexpected version draft.')
      job = { path: '/api/deposit/depositions/' + created.id, id: Number(created.id), series, version }
      await save(key, job)
    }
    if (!job?.bucket) {
      const resume = !parent && resumeDraftId && /^\d+$/.test(String(resumeDraftId))
      const draft = job ? await api(token, job.path) : resume
        ? await api(token, '/api/deposit/depositions/' + resumeDraftId)
        : await api(token, '/api/deposit/depositions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
          })
      if (job && (draft.id !== job.id || draft.submitted || !Array.isArray(draft.files) || draft.files.length))
        throw Error('The new version draft must be empty before uploading the selected files.')
      if (resume && (draft.submitted || draft.metadata?.title || draft.files?.length))
        throw Error('Only an empty unpublished draft can be resumed.')
      const bucket = new URL(draft.links.bucket)
      if (
        !Number.isSafeInteger(draft.id) ||
        bucket.origin !== provider ||
        !/^\/api\/files\/[\da-f-]+\/?$/i.test(bucket.pathname)
      )
        throw Error('Unexpected Zenodo draft metadata.')
      job = { ...job, path: '/api/deposit/depositions/' + draft.id, bucket: bucket.pathname.replace(/\/$/, ''), id: draft.id }
      await save(key, job)
    }
    if (!job.doi) {
      // The legacy deposition API can report a production prefix on Sandbox.
      // Reserve through the native records API and use its actual identifier.
      const nativePath = '/api/records/' + job.id + '/draft'
      let native = await api(token, nativePath)
      if (!native.pids?.doi?.identifier && !doiPattern.test(native.doi || ''))
        native = await api(token, nativePath + '/pids/doi', { method: 'POST' })
      const doi = native.pids?.doi?.identifier || native.doi
      if (!doiPattern.test(doi || '')) throw Error('Zenodo has not confirmed the DOI for draft ' + job.id + '.')
      job.doi = doi
      await save(key, job)
    }
    const reader = readerOrigin + '/' + job.doi
    const result = { reader, doi: job.doi, ...(job.series && { conceptDoi: prefix + '/zenodo.' + job.series }), record: provider + '/records/' + job.id }
    if (job.done) return result
    const current = await api(token, job.path)
    if (!current.submitted) {
      const related = { identifier: reader, relation: 'isVariantFormOf', scheme: 'url' }
      const metadata = {
        title,
        creators,
        upload_type: 'publication',
        publication_type: 'preprint',
        version: String(job.version ?? 1),
        description: '<p>DraftMatter preprint. <a href="' + reader + '">Read this paper on DraftMatter</a>.</p>',
        access_right: 'open',
        license: 'cc-by-4.0',
        related_identifiers: [related]
      }
      await api(token, job.path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metadata })
      })
      const { html: stamped, pdf: bytes } = await artifacts({ html, title, authors: displayNames }, result, metadata.version)
      for (const [file, body] of [
        ['paper.html', stamped],
        ['paper.pdf', bytes],
        ...(archive ? [['project.zip', archive]] : [])
      ]) {
        await api(token, job.bucket + '/' + file, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body
        })
      }
      if (stagedArchive) {
        let verified = false
        const signal = AbortSignal.timeout(15 * 60 * 1000)
        async function* checkedArchive() {
          let size = 0
          const sha = createHash('sha256')
          for await (const part of stagedArchive.open()) {
            signal.throwIfAborted()
            if (!size && (part.length < 4 || new DataView(part.buffer, part.byteOffset, part.byteLength).getUint32(0, true) !== 0x04034b50))
              throw Error('Invalid ZIP archive.')
            size += part.byteLength
            if (size > stagedArchive.size) throw Error('Project ZIP exceeds the declared length.')
            sha.update(part)
            yield part
          }
          verified = size === stagedArchive.size && sha.digest('hex') === stagedArchive.sha256
          if (!verified) throw Error('Project ZIP integrity check failed.')
        }
        await api(token, job.bucket + '/project.zip', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(stagedArchive.size) },
          duplex: 'half',
          body: checkedArchive(),
          signal
        })
        if (!verified) throw Error('The project ZIP transfer was incomplete.')
      }
      await api(token, job.path + '/actions/publish', { method: 'POST' })
    }
    const publicRecord = await request(provider + '/api/records/' + job.id, { signal: AbortSignal.timeout(15000) })
    if (!publicRecord.ok) throw Error('Public record is not ready yet. Retry to check the same deposit.')
    const record = await publicRecord.json()
    if (
      record.doi !== job.doi ||
      (job.series && record.conceptdoi !== prefix + '/zenodo.' + job.series) ||
      !record.metadata?.related_identifiers?.some((r) => r.identifier === reader) ||
      !['paper.html', 'paper.pdf', ...(archive || stagedArchive ? ['project.zip'] : [])].every((name) => record.files?.some((f) => f.key === name))
    )
      throw Error('Public files or return link could not be verified.')
    if (doiPattern.test(record.conceptdoi)) {
      result.conceptDoi = record.conceptdoi
      job.series = record.conceptdoi.split('.').pop()
    }
    job.done = true
    await save(key, job)
    return result
  }
}

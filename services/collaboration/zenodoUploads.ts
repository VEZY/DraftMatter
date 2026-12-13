import { createHash, randomBytes } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { StagedArchive } from '../../integrations/zenodo/deposit.mjs'
import { PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_QUOTA_BYTES } from '../../src/collaboration/projectFiles'
import { CollaborationHttpError } from './httpApi'
import { ObjectStorageError, type ObjectStorage } from './objectStorage'

export const MAX_ZENODO_ZIP_BYTES = PROJECT_FILE_QUOTA_BYTES + 2 * 1024 * 1024
const reservationLock = [0x444d5a55, 1] // DMZU, independent of synchronized file reservations.
const ttl = 60 * 60 * 1000
const expires = () => new Date(Date.now() + ttl)
const missing = () => new CollaborationHttpError(404, 'zenodo-upload', 'Project upload unavailable. Start a new upload.')
const changed = () => new CollaborationHttpError(409, 'zenodo-upload-changed', 'The archive part changed. Start a new upload.')
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const partSize = (size: number, number: number) => Math.min(PROJECT_FILE_CHUNK_BYTES, size - (number - 1) * PROJECT_FILE_CHUNK_BYTES)

interface Upload { id: string; size: number; hashes: string[] }
type Database = Pick<PoolClient, 'query'>

// Writes run under ZenodoService's per-account and environment lock. Object
// names contain only random upload IDs. The database is the access authority.
export class ZenodoUploads {
  private readonly prefix: string
  constructor(private objects: ObjectStorage, prefix = 'draftmatter') {
    this.prefix = prefix.replace(/^\/+|\/+$/g, '') + '/zenodo-uploads/'
  }

  async begin(client: PoolClient, scope: string[], size: number) {
    if (!Number.isSafeInteger(size) || size < 4 || size > MAX_ZENODO_ZIP_BYTES)
      throw new CollaborationHttpError(400, 'zenodo-upload-size', 'Invalid project ZIP size.')
    const id = randomBytes(32).toString('hex')
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    try {
      // Serialize reservations across accounts and service replicas. Also cap
      // their number so tiny or abandoned uploads cannot grow without bound.
      await client.query('SELECT pg_advisory_xact_lock($1::integer, $2::integer)', reservationLock)
      const { rows } = await client.query<{user_id: string; size: number}>('SELECT user_id, size FROM draftmatter_zenodo_uploads')
      const own = rows.filter(row => row.user_id === scope[0])
      const reserved = (entries: typeof rows) => entries.reduce((sum, row) => sum + row.size, 0)
      if (own.length >= 4 || reserved(own) + size > MAX_ZENODO_ZIP_BYTES || rows.length >= 64 || reserved(rows) + size > 4 * MAX_ZENODO_ZIP_BYTES)
        throw new CollaborationHttpError(429, 'zenodo-upload-busy', 'Temporary upload storage is busy. Cancel unfinished uploads or retry later.')
      await client.query('INSERT INTO draftmatter_zenodo_uploads(user_id,environment,id,size,expires_at) VALUES($1,$2,$3,$4,$5)',
        [...scope, id, size, expires()])
      await client.query('COMMIT')
      return { id }
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  }

  private async get(db: Database, scope: string[], id: string) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw missing()
    const { rows } = await db.query<Upload>(
      'SELECT id,size,hashes FROM draftmatter_zenodo_uploads WHERE user_id=$1 AND environment=$2 AND id=$3 AND expires_at>$4',
      [...scope, id, new Date()])
    if (!rows.length) throw missing()
    return rows[0]
  }

  async checkPart(db: Database, scope: string[], id: string, number: number, hash: string, length?: number) {
    const { size, hashes } = await this.get(db, scope, id)
    if (!Number.isSafeInteger(number) || number < 1 || partSize(size, number) < 1 || (length !== undefined && length !== partSize(size, number)))
      throw new CollaborationHttpError(400, 'zenodo-upload-part', 'Invalid ZIP part number or size.')
    if (number > hashes.length + 1)
      throw new CollaborationHttpError(409, 'zenodo-upload-order', 'Upload ZIP parts in order.')
    if (number <= hashes.length && hashes[number - 1] !== hash) throw changed()
    return hashes
  }

  async put(client: PoolClient, scope: string[], id: string, number: number, hash: string, bytes: Uint8Array) {
    const hashes = await this.checkPart(client, scope, id, number, hash, bytes.length)
    if (digest(bytes) !== hash) throw new CollaborationHttpError(400, 'zenodo-upload-hash', 'Incorrect ZIP part checksum.')
    if (number === 1 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) !== 0x04034b50)
      throw new CollaborationHttpError(400, 'zenodo-upload-zip', 'Invalid ZIP archive.')
    if (number <= hashes.length) return
    const key = this.prefix + id + '/' + number
    try {
      await this.objects.put(key, bytes, { immutable: true })
    } catch (error) {
      // A previous process may have written the part but missed its DB checkpoint.
      if (!(error instanceof ObjectStorageError) || error.code !== 'already-exists') throw error
      if (digest((await this.objects.get(key)).bytes) !== hash) throw changed()
    }
    const saved = await client.query(
      'UPDATE draftmatter_zenodo_uploads SET hashes=$4::jsonb,expires_at=$5 WHERE user_id=$1 AND environment=$2 AND id=$3 AND expires_at>$6',
      [...scope, id, JSON.stringify([...hashes, hash]), expires(), new Date()])
    if (!saved.rowCount) throw missing()
  }

  async prepare(client: PoolClient, scope: string[], id: string): Promise<StagedArchive> {
    const { size, hashes } = await this.get(client, scope, id)
    if (hashes.length !== Math.ceil(size / PROJECT_FILE_CHUNK_BYTES))
      throw new CollaborationHttpError(409, 'zenodo-upload-incomplete', 'Finish uploading the project ZIP before publishing.')
    const lease = await client.query(
      'UPDATE draftmatter_zenodo_uploads SET expires_at=$4 WHERE user_id=$1 AND environment=$2 AND id=$3 AND expires_at>$5',
      [...scope, id, expires(), new Date()])
    if (!lease.rowCount) throw missing()
    const prefix = this.prefix + id + '/'
    const objects = this.objects
    async function* open() {
      for (const [index, hash] of hashes.entries()) {
        const { bytes } = await objects.get(prefix + (index + 1))
        if (bytes.length !== partSize(size, index + 1) || digest(bytes) !== hash) throw changed()
        yield bytes
      }
    }
    // Compute the same content key as a legacy base64 upload, before any
    // external draft can be created. Recheck each object as it is streamed.
    const sha = createHash('sha256')
    for await (const part of open()) sha.update(part)
    return { id, size, sha256: sha.digest('hex'), open }
  }

  private async discard(keys: string[]) {
    for (let i = 0; i < keys.length; i += 4)
      await Promise.all(keys.slice(i, i + 4).map(key => this.objects.delete(key)))
  }

  async remove(client: PoolClient, scope: string[], id?: string) {
    const result = await client.query<{ id: string }>(
      'DELETE FROM draftmatter_zenodo_uploads WHERE user_id=$1 AND environment=$2' + (id === undefined ? '' : ' AND id=$3') + ' RETURNING id',
      id === undefined ? scope : [...scope, id])
    for (const row of result.rows) await this.discard(await this.objects.list(this.prefix + row.id + '/'))
  }

  async cleanup(pool: Pool) {
    await pool.query('DELETE FROM draftmatter_zenodo_uploads WHERE expires_at<=$1', [new Date()])
    // List first, then take the live-ID snapshot. Every writer reserves its ID
    // before putting any bytes. This also collects interrupted removals and
    // cascaded account erasures, even if publishing has since been disabled.
    const keys = await this.objects.list(this.prefix)
    if (!keys.length) return
    const { rows } = await pool.query<{ id: string }>('SELECT id FROM draftmatter_zenodo_uploads')
    const live = new Set(rows.map(row => row.id))
    await this.discard(keys.filter(key => key.startsWith(this.prefix) && !live.has(key.slice(this.prefix.length).split('/')[0])))
  }
}

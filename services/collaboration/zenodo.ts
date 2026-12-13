import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { createDeposit, DepositError, previousPublication, PublicationInputError, ReaderUnavailable, type Paper } from '../../integrations/zenodo/deposit.mjs'
import { CollaborationHttpError } from './httpApi'
import type { ZenodoUploads } from './zenodoUploads'

export interface ZenodoConfig {
  environment: 'sandbox' | 'production'
  clientId: string
  secret: string
  key: Buffer
  redirect: string
  readerOrigin: string
  renderer: string
}

export function zenodoConfig(env: NodeJS.ProcessEnv, allowedOrigins: string[]): ZenodoConfig | undefined {
  const environment = env.DM_ZENODO_ENVIRONMENT
  if (!environment) return
  const { DM_ZENODO_CLIENT_ID: clientId, DM_ZENODO_CLIENT_SECRET: secret } = env
  const key = Buffer.from(env.DM_ZENODO_ENCRYPTION_KEY ?? '', 'base64')
  const app = new URL(env.DM_ZENODO_APP_ORIGIN || 'https://app.draftmatter.eu')
  const readerOrigin = env.DM_PAPERS_ORIGIN || 'https://papers.draftmatter.eu'
  const reader = new URL(readerOrigin)
  if (
    !['sandbox', 'production'].includes(environment) ||
    !clientId ||
    !secret ||
    key.length !== 32 ||
    !allowedOrigins.includes(app.origin) ||
    app.protocol !== 'https:' ||
    reader.protocol !== 'https:' ||
    reader.origin !== readerOrigin
  ) {
    throw Error('Invalid Zenodo operator configuration.')
  }
  return {
    environment: environment as ZenodoConfig['environment'],
    clientId,
    secret,
    key,
    redirect: app.origin + '/settings/zenodo/callback',
    readerOrigin: reader.origin,
    renderer: env.DM_ZENODO_RENDERER_URL || 'http://zenodo-renderer:4175/render'
  }
}

const invalidGrant = () => new CollaborationHttpError(409, 'zenodo-reconnect', 'Connect your Zenodo account again.')
interface Tokens {
  access: string
  refresh?: string
  expires?: number
}
type OAuthResponse = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  scope?: string
}
function encode(tokens: Tokens, key: Buffer, aad: Buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aad)
  return Buffer.concat([iv, cipher.update(JSON.stringify(tokens)), cipher.final(), cipher.getAuthTag()]).toString(
    'base64'
  )
}
function decode(encrypted: string, key: Buffer, aad: Buffer): Tokens {
  const value = Buffer.from(encrypted, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
  cipher.setAAD(aad)
  cipher.setAuthTag(value.subarray(-16))
  return JSON.parse(Buffer.concat([cipher.update(value.subarray(12, -16)), cipher.final()]).toString())
}

export class ZenodoService {
  private readonly origin: string
  private readonly deposit: ReturnType<typeof createDeposit>
  constructor(
    private pool: Pool,
    private config: ZenodoConfig,
    private uploads: ZenodoUploads,
    private request: typeof fetch = fetch
  ) {
    this.origin = config.environment === 'sandbox' ? 'https://sandbox.zenodo.org' : 'https://zenodo.org'
    this.deposit = createDeposit({
      production: config.environment === 'production',
      readerOrigin: config.readerOrigin,
      request,
      artifacts: async (paper, result, version) => {
        const response = await request(config.renderer, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(90_000),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...paper, ...result, version })
        })
        if (!response.ok) throw Error('PDF preparation failed.')
        const { html, pdf } = (await response.json()) as { html: string; pdf: string }
        const bytes = Buffer.from(pdf, 'base64')
        if (!html.startsWith('<!doctype html>') || bytes.subarray(0, 5).toString() !== '%PDF-')
          throw Error('Invalid publication output.')
        return { html, pdf: bytes }
      }
    })
  }

  private scope(user: string) {
    return [user, this.config.environment]
  }
  private aad(user: string) {
    return Buffer.from(JSON.stringify(this.scope(user)))
  }

  // Session locks serialize remote operations across service replicas. Each
  // draft checkpoint is committed before the next external side effect.
  private async locked<T>(user: string, run: (client: PoolClient) => Promise<T>): Promise<T> {
    const hash = createHash('sha256').update(this.aad(user)).digest()
    const lock = [hash.readInt32BE(), hash.readInt32BE(4)]
    const client = await this.pool.connect()
    let acquired = false,
      discard = false
    try {
      acquired = (await client.query('SELECT pg_try_advisory_lock($1::int,$2::int) AS locked', lock)).rows[0].locked
      if (!acquired) throw new CollaborationHttpError(409, 'zenodo-busy', 'A Zenodo operation is already in progress.')
      return await run(client)
    } finally {
      try {
        if (acquired) await client.query('SELECT pg_advisory_unlock($1::int,$2::int)', lock)
      } catch {
        discard = true
      }
      client.release(discard)
    }
  }

  async previous(doi: string) {
    try {
      return await previousPublication({ production: this.config.environment === 'production', doi, request: this.request })
    } catch (error) {
      if (error instanceof PublicationInputError) throw new CollaborationHttpError(400, 'zenodo-paper', error.message)
      throw new CollaborationHttpError(502, 'zenodo-previous', 'Could not verify the previous Zenodo record. Try again.')
    }
  }

  async status(user: string) {
    const result = await this.pool.query(
      'SELECT encrypted_tokens IS NOT NULL AS connected FROM draftmatter_zenodo_connections WHERE user_id=$1 AND environment=$2',
      this.scope(user)
    )
    return {
      available: true,
      connected: result.rows[0]?.connected === true,
      environment: this.config.environment,
      webSettingsUrl: new URL('/settings/security', this.config.redirect).href
    }
  }

  async connect(user: string) {
    return this.locked(user, async (client) => {
      const state = randomBytes(32).toString('hex')
      await client.query(
        `INSERT INTO draftmatter_zenodo_connections(user_id, environment, state_hash, state_expires_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(user_id,environment) DO UPDATE SET state_hash=excluded.state_hash,state_expires_at=excluded.state_expires_at`,
        [...this.scope(user), createHash('sha256').update(state).digest('hex'), new Date(Date.now() + 600_000)]
      )
      const query = new URLSearchParams({
        client_id: this.config.clientId,
        response_type: 'code',
        redirect_uri: this.config.redirect,
        scope: 'deposit:write deposit:actions',
        state
      })
      return { url: this.origin + '/oauth/authorize?' + query }
    })
  }
  private async exchange(fields: Record<string, string>): Promise<Tokens> {
    const response = await this.request(this.origin + '/oauth/token', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      body: new URLSearchParams({ client_id: this.config.clientId, client_secret: this.config.secret, ...fields })
    })
    const data = (await response.json()) as OAuthResponse
    if (data.error === 'invalid_grant') throw invalidGrant()
    if (
      !response.ok ||
      typeof data.access_token !== 'string' ||
      !data.access_token ||
      (typeof data.scope === 'string' &&
        !['deposit:write', 'deposit:actions'].every((scope) => data.scope!.split(' ').includes(scope)))
    ) {
      throw new CollaborationHttpError(502, 'zenodo-authorization', 'Zenodo did not grant publication access.')
    }
    return {
      access: data.access_token,
      refresh: data.refresh_token ?? fields.refresh_token,
      expires: data.expires_in && data.expires_in > 0 ? Date.now() + data.expires_in * 1000 : undefined
    }
  }
  private async storeTokens(client: PoolClient, user: string, tokens: Tokens | null) {
    await client.query(
      'UPDATE draftmatter_zenodo_connections SET encrypted_tokens=$3 WHERE user_id=$1 AND environment=$2',
      [...this.scope(user), tokens && encode(tokens, this.config.key, this.aad(user))]
    )
  }
  async complete(user: string, input: { code: string; state: string }) {
    if (
      !input ||
      !/^[a-f0-9]{64}$/.test(input.state) ||
      typeof input.code !== 'string' ||
      !input.code.length ||
      input.code.length > 2048
    )
      throw new CollaborationHttpError(400, 'zenodo-callback', 'Invalid Zenodo response.')
    return this.locked(user, async (client) => {
      const matches = await client.query(
        `UPDATE draftmatter_zenodo_connections SET state_hash=NULL,state_expires_at=NULL
        WHERE user_id=$1 AND environment=$2 AND state_hash=$3 AND state_expires_at>$4`,
        [...this.scope(user), createHash('sha256').update(input.state).digest('hex'), new Date()]
      )
      if (!matches.rowCount)
        throw new CollaborationHttpError(
          403,
          'zenodo-state',
          'The authorization expired or belongs to a different account.'
        )
      await this.storeTokens(
        client,
        user,
        await this.exchange({ grant_type: 'authorization_code', code: input.code, redirect_uri: this.config.redirect })
      )
      return { connected: true }
    })
  }
  async disconnect(user: string) {
    return this.locked(user, async (client) => {
      await this.discardUploads(client, user)
      await client.query(
        'DELETE FROM draftmatter_zenodo_connections WHERE user_id=$1 AND environment=$2',
        this.scope(user)
      )
      return { connected: false }
    })
  }

  private async discardUploads(client: PoolClient, user: string, id?: string) {
    try { await this.uploads.remove(client, this.scope(user), id) }
    catch {
      // The background sweep will retry. An already verified publication or
      // an account disconnect must not appear to fail because storage is down.
      process.stderr.write('DraftMatter will retry temporary Zenodo archive cleanup.\n')
    }
  }

  private async connected(db: Pick<PoolClient, 'query'>, user: string) {
    const result = await db.query(
      'SELECT encrypted_tokens FROM draftmatter_zenodo_connections WHERE user_id=$1 AND environment=$2',
      this.scope(user)
    )
    if (!result.rows[0]?.encrypted_tokens) throw invalidGrant()
    return result.rows[0].encrypted_tokens as string
  }

  async beginUpload(user: string, input: {size: number}) {
    return this.locked(user, async client => {
      await this.connected(client, user)
      return this.uploads.begin(client, this.scope(user), input?.size)
    })
  }

  async authorizePart(user: string, id: string, number: number, hash: string, length?: number) {
    await this.connected(this.pool, user)
    await this.uploads.checkPart(this.pool, this.scope(user), id, number, hash, length)
  }

  async putPart(user: string, id: string, number: number, hash: string, bytes: Uint8Array) {
    return this.locked(user, async client => {
      await this.connected(client, user)
      await this.uploads.put(client, this.scope(user), id, number, hash, bytes)
    })
  }

  async cancelUpload(user: string, id: string) {
    return this.locked(user, async client => {
      await this.connected(client, user)
      await this.uploads.remove(client, this.scope(user), id)
    })
  }

  async publish(user: string, paper: Paper) {
    return this.locked(user, async (client) => {
      const encrypted = await this.connected(client, user)
      if (paper?.projectUploadId !== undefined && paper.projectArchive !== undefined)
        throw new CollaborationHttpError(400, 'zenodo-paper', 'Supply only one project archive.')
      const stagedArchive = paper?.projectUploadId === undefined ? undefined
        : await this.uploads.prepare(client, this.scope(user), paper.projectUploadId)
      let tokens = decode(encrypted, this.config.key, this.aad(user))
      try {
        if (tokens.expires && tokens.expires <= Date.now() + 60_000) {
          if (!tokens.refresh) throw invalidGrant()
          tokens = await this.exchange({ grant_type: 'refresh_token', refresh_token: tokens.refresh })
          await this.storeTokens(client, user, tokens)
        }
        const result = await this.deposit({
          token: tokens.access,
          paper,
          stagedArchive,
          load: async (hash) =>
            (
              await client.query(
                'SELECT job FROM draftmatter_zenodo_deposits WHERE user_id=$1 AND environment=$2 AND content_hash=$3',
                [...this.scope(user), hash]
              )
            ).rows[0]?.job,
          save: async (hash, job) => {
            await client.query(
              `INSERT INTO draftmatter_zenodo_deposits(user_id,environment,content_hash,job) VALUES($1,$2,$3,$4)
              ON CONFLICT(user_id,environment,content_hash) DO UPDATE SET job=excluded.job`,
              [...this.scope(user), hash, job]
            )
          }
        })
        if (stagedArchive) await this.discardUploads(client, user, stagedArchive.id)
        return result
      } catch (error) {
        if (error instanceof PublicationInputError) throw new CollaborationHttpError(400, 'zenodo-paper', error.message)
        if (error instanceof ReaderUnavailable) {
          throw new CollaborationHttpError(503, 'zenodo-reader-unavailable', error.message)
        }
        if (error instanceof DepositError && [403, 404].includes(error.status)) {
          throw new CollaborationHttpError(
            409,
            'zenodo-draft-access',
            'Zenodo could not open this deposit. Check your drafts in Zenodo and reconnect the account that owns it.'
          )
        }
        if (
          (error instanceof DepositError && error.status === 401) ||
          (error instanceof CollaborationHttpError && error.code === 'zenodo-reconnect')
        ) {
          await this.storeTokens(client, user, null)
          throw invalidGrant()
        }
        throw new CollaborationHttpError(
          502,
          'zenodo-publish',
          'The deposit is unconfirmed. Retry with the same manuscript to resume it.'
        )
      }
    })
  }
}

import type { Pool } from 'pg'

export interface AccountIdentityAdmin {
  read?(subject: string): Promise<unknown>
  erase(subject: string): Promise<void>
}

export function keycloakAccountAdmin(realm: string, clientId: string, secret: string): AccountIdentityAdmin {
  const url = new URL(realm)
  const match = /^\/realms\/([\w-]+)\/?$/.exec(url.pathname)
  if (!match || url.username || url.password || url.search || url.hash) throw new Error('Invalid Keycloak account administration realm.')
  const base = `${url.origin}/admin/realms/${match[1]}/users/`
  const endpoint = new URL('protocol/openid-connect/token', url.href.replace(/\/?$/, '/'))
  async function authorization(subject: string) {
      if (!/^[\w-]+$/.test(subject)) throw new Error('Unsupported Keycloak subject.')
      const token = await fetch(endpoint, {method:'POST', redirect:'error', signal:AbortSignal.timeout(15000), body:new URLSearchParams({
        grant_type:'client_credentials', client_id:clientId, client_secret:secret,
      })})
      if (!token.ok) throw new Error('Keycloak service authentication failed.')
      const {access_token} = await token.json() as {access_token?:string}
      if (!access_token) throw new Error('Keycloak returned no access token.')
      const target = base + encodeURIComponent(subject)
      const request = {redirect:'error' as const, signal:AbortSignal.timeout(15000), headers:{authorization:`Bearer ${access_token}`}}
      return {target, request}
  }
  return {
    async read(subject) {
      const {target, request} = await authorization(subject)
      const response = await fetch(target, request)
      if (!response.ok) throw new Error('Keycloak account export failed.')
      const {username,email,firstName,lastName,emailVerified,createdTimestamp,attributes} = await response.json() as {username?:string; email?:string; firstName?:string; lastName?:string; emailVerified?:boolean; createdTimestamp?:number; attributes?:{orcid?:string[]}}
      return {username,email,firstName,lastName,emailVerified,createdTimestamp,orcid:attributes?.orcid}
    },
    async erase(subject) {
      const {target, request} = await authorization(subject)
      const logout = await fetch(target + '/logout', {...request, method:'POST'})
      if (!logout.ok && logout.status !== 404) throw new Error('Keycloak session revocation failed.')
      const deletion = await fetch(target, {...request, method:'DELETE'})
      if (!deletion.ok && deletion.status !== 404) throw new Error('Keycloak account deletion failed.')
    },
  }
}

export async function processAccountErasures(pool: Pool, identity: AccountIdentityAdmin) {
  const pending = await pool.query<{id:string; identity_subject:string; email:string}>(
    `SELECT u.id,u.identity_subject,u.email FROM draftmatter_account_closures c
    JOIN draftmatter_users u ON u.id=c.user_id
    WHERE u.identity_subject IS NOT NULL AND EXISTS (
      SELECT 1 FROM draftmatter_closed_identities d WHERE d.digest=encode(sha256(convert_to(u.id,'UTF8')),'hex')
    ) AND NOT EXISTS (
      SELECT 1 FROM draftmatter_memberships m WHERE m.user_id=u.id AND m.revoked_at IS NULL AND m.role='owner'
    ) ORDER BY c.requested_at LIMIT 20`,
  )
  for (const account of pending.rows) {
    await identity.erase(account.identity_subject)
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const claim = await client.query('SELECT 1 FROM draftmatter_account_closures WHERE user_id=$1 FOR UPDATE',[account.id])
      if (claim.rowCount) {
        const id = [account.id]
        await client.query("UPDATE draftmatter_closed_identities SET expires_at=CURRENT_TIMESTAMP + interval '1 day' WHERE digest=encode(sha256(convert_to($1,'UTF8')),'hex')",id)
        await client.query("INSERT INTO draftmatter_users(id) VALUES ('deleted-account') ON CONFLICT DO NOTHING")
        await client.query('DELETE FROM draftmatter_invitations WHERE created_by=$1 OR accepted_by=$1 OR lower(email)=lower($2)',[account.id,account.email])
        await client.query('DELETE FROM draftmatter_project_reviewers WHERE created_by=$1 OR accepted_by=$1 OR lower(email)=lower($2)',[account.id,account.email])
        await client.query('DELETE FROM draftmatter_review_requests WHERE requested_by=$1 OR reviewer_id=$1',id)
        await client.query('UPDATE draftmatter_review_requests SET decided_by=NULL,decision_note=NULL WHERE decided_by=$1',id)
        await client.query("UPDATE draftmatter_notifications SET actor_id='deleted-account' WHERE actor_id=$1",id)
        await client.query("UPDATE draftmatter_project_roles SET assigned_by='deleted-account' WHERE assigned_by=$1",id)
        await client.query('DELETE FROM draftmatter_audit_events WHERE actor_id=$1 OR target_id=$1',id)
        await client.query("UPDATE draftmatter_project_files SET created_by='deleted-account' WHERE created_by=$1",id)
        await client.query("UPDATE draftmatter_recovery_checkpoints SET created_by='deleted-account' WHERE created_by=$1",id)
        await client.query('DELETE FROM draftmatter_rate_limit_events WHERE principal_key=$1',id)
        await client.query('DELETE FROM draftmatter_users WHERE id=$1',id)
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
  }
  await pool.query('DELETE FROM draftmatter_closed_identities WHERE expires_at<CURRENT_TIMESTAMP AND NOT EXISTS (SELECT 1 FROM draftmatter_account_closures WHERE encode(sha256(convert_to(user_id,\'UTF8\')),\'hex\')=digest)')
}

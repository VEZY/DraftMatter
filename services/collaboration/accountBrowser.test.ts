import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'
import { Pool } from 'pg'
import { createServer as vite } from 'vite'
import { expect, it } from 'vitest'
import * as Y from 'yjs'
import { accountExport } from './accountExport'
import { keycloakAccountAdmin, processAccountErasures } from './accountErasure'
import { PostgresEntitlementService, SignedEntitlementWebhookProcessor } from './entitlements'
import { createCollaborationHttpApi, handleNodeHttpRequest } from './httpApi'
import { CollaborationMaintenanceCoordinator } from './maintenance'
import { runCollaborationMigrations } from './migrations'
import { MemoryObjectStorage } from './objectStorage'
import { OidcIdentityVerifier } from './oidcIdentity'
import { PostgresCollaborationStore } from './postgresStore'
import { PostgresWorkspaceService } from './postgresWorkspaceService'
import { PostgresProjectFileService } from './projectFiles'
import { MemoryProjectFileStorage } from './projectFileStorage'

it.skipIf(process.env.DM_TEST_ACCOUNT_BROWSER !== '1')('exports and closes approved and pending accounts via the browser', async () => {
  const identity = 'http://127.0.0.1:54877'
  const app = 'http://127.0.0.1:54878'
  const service = 'http://127.0.0.1:54879'
  const realmName = 'account-test-' + Date.now()
  const issuer = identity + '/realms/' + realmName
  const secret = 'local-fixture-secret'
  const password = 'Local-fixture-Password!'
  const credentials = [{type:'password', value:password}]
  const login = async (realm: string, values: Record<string,string>) => {
    const response = await fetch(realm + '/protocol/openid-connect/token', {method:'POST', body:new URLSearchParams(values)})
    expect(response.ok).toBe(true)
    return (await response.json() as {access_token:string}).access_token
  }
  const master = await login(identity+'/realms/master',{grant_type:'password',client_id:'admin-cli',username:'localadmin',password:'local-test-only'})
  const admin = async (path:string, method='GET', value?:unknown) => {
    return fetch(identity+'/admin/realms'+path,{method,headers:{authorization:'Bearer '+master,'content-type':'application/json'},body:value===undefined?undefined:JSON.stringify(value)})
  }
  const seed = await admin('', 'POST', {
    realm:realmName,enabled:true, ...(process.env.DM_TEST_ACCOUNT_THEME ? {accountTheme:'draftmatter',loginTheme:'draftmatter'} : {}), roles:{realm:[{name:'alpha'}]},
    clients:[{clientId:'draftmatter',publicClient:true,standardFlowEnabled:true,directAccessGrantsEnabled:true,redirectUris:[app+'/*'],webOrigins:[app],protocolMappers:[
      {name:'roles',protocol:'openid-connect',protocolMapper:'oidc-usermodel-realm-role-mapper',config:{'claim.name':'draftmatter_roles',multivalued:'true','access.token.claim':'true','jsonType.label':'String'}},
      {name:'audience',protocol:'openid-connect',protocolMapper:'oidc-audience-mapper',config:{'included.custom.audience':'draftmatter','access.token.claim':'true'}},
    ]},{clientId:'account-worker',secret,serviceAccountsEnabled:true}],
    users:['approved','pending','successor'].map(username => ({username,email:username+'@example.test',emailVerified:true,enabled:true,firstName:username,lastName:'Fixture',credentials,realmRoles:username==='pending'?['default-roles-'+realmName]:['default-roles-'+realmName,'alpha']})),
  })
  expect(seed.status).toBe(201)
  const base = '/' + realmName
  const workerClients = await (await admin(base+'/clients?clientId=account-worker')).json() as {id:string}[]
  const worker = await (await admin(base+'/clients/'+workerClients[0].id+'/service-account-user')).json() as {id:string}
  const managers = await (await admin(base+'/clients?clientId=realm-management')).json() as {id:string}[]
  const role = await (await admin(base+'/clients/'+managers[0].id+'/roles/manage-users')).json()
  expect((await admin(base+'/users/'+worker.id+'/role-mappings/clients/'+managers[0].id,'POST',[role])).status).toBe(204)
  const pool = new Pool({connectionString:'postgres://postgres:local-test-only@127.0.0.1:54876/draftmatter_test_accounts'})
  const verifier = new OidcIdentityVerifier({issuer,audience:'draftmatter',jwksUri:issuer+'/protocol/openid-connect/certs',requiredAlphaRole:'alpha'})
  const workspaces = new PostgresWorkspaceService({pool,identity:verifier})
  const objects = new MemoryObjectStorage()
  const persistence = new PostgresCollaborationStore({pool,objects})
  const files = new PostgresProjectFileService({pool,storage:new MemoryProjectFileStorage(),authorization:{authorizeProject: workspaces.authorizeProjectFileTransfer.bind(workspaces)}})
  const identityAdmin = keycloakAccountAdmin(issuer,'account-worker',secret)
  const maintenance = new CollaborationMaintenanceCoordinator({pool,objects,persistence,fileTransfers:files})
  const api = createCollaborationHttpApi({
    workspaces, publicConfig:{oidcIssuer:issuer,oidcClientId:'draftmatter'}, allowedOrigins:[app],
    entitlements:new PostgresEntitlementService(pool), webhooks:new SignedEntitlementWebhookProcessor({pool,secret:new Uint8Array(32)}),
    readiness:async()=>{},dashboard:persistence.dashboard,connections:()=>0,
    accountArchive:accountExport(pool,workspaces,objects,files,identityAdmin),accountErasureEnabled:true,
  })
  const server = createServer((request,response)=>void handleNodeHttpRequest(request,response,api))
  const frontend = await vite({server:{host:'127.0.0.1',port:54878,strictPort:true},define:{'import.meta.env.VITE_DRAFTMATTER_COLLABORATION_URL':JSON.stringify(service)}})
  const browser = await chromium.launch()
  try {
    await runCollaborationMigrations(pool)
    await new Promise<void>(resolve=>server.listen(54879,'127.0.0.1',resolve))
    await frontend.listen()
    const access = (username:string) => login(issuer,{grant_type:'password',client_id:'draftmatter',username,password})
    const approvedSession = await fetch(issuer+'/protocol/openid-connect/token',{method:'POST',body:new URLSearchParams({
      grant_type:'password',client_id:'draftmatter',username:'approved',password,
    })})
    const {access_token:approved,refresh_token:refresh} = await approvedSession.json() as {access_token:string;refresh_token:string}
    const successor = await access('successor')
    const successorId = (await workspaces.getCurrentIdentity(successor)).userId
    const scope = {workspaceId:realmName,projectId:'paper'}
    const privateId = 'private-' + realmName
    await workspaces.createWorkspace(approved,{id:privateId,name:'Private'})
    await workspaces.createProject(approved,privateId,{id:'draft',name:'Private draft'})
    await workspaces.createWorkspace(approved,{id:scope.workspaceId,name:'Shared'})
    await workspaces.createProject(approved,scope.workspaceId,{id:scope.projectId,name:'Paper'})
    await pool.query("INSERT INTO draftmatter_memberships(workspace_id,user_id,role) VALUES($1,$2,'editor')",[scope.workspaceId,successorId])
    const paper = new Y.Doc()
    paper.getText('manuscript').insert(0,'Retained manuscript')
    await persistence.appendUpdate(scope,Y.encodeStateAsUpdate(paper))
    await persistence.createSnapshot(scope,'saved-version')
    paper.destroy()
    const data = Buffer.from('local fixture file')
    const upload = await files.begin(approved,scope,{path:'data.txt',size:data.length,mediaType:'text/plain'})
    await files.putPart(approved,scope,upload.id,1,data,createHash('sha256').update(data).digest('hex'))
    await files.complete(approved,scope,upload.id)
    await workspaces.transferOwnership(approved,scope.workspaceId,successorId)
    for (const username of ['approved','pending']) {
      const context = await browser.newContext()
      try {
        const page = await context.newPage()
        await page.goto(app)
        await page.getByRole('button',{name:'Sign in',exact:true}).click()
        await page.locator('#username').fill(username)
        await page.locator('#password').fill(password)
        await page.locator('#kc-login').click()
        await page.getByRole('button',{name:/Account menu/}).click()
        await page.getByRole('button',{name:'Settings',exact:true}).click()
        await page.getByLabel('Publication name').fill(username+' Published')
        await page.getByRole('button',{name:'Save profile'}).click()
        await page.getByText('Profile saved.').waitFor()
        await page.getByRole('link',{name:'Password and connections'}).click()
        const deviceTab = context.waitForEvent('page')
        await page.getByRole('link',{name:'Manage signed-in devices'}).click()
        const devices = await deviceTab
        await devices.getByRole('heading', {name:/Device activity|signed.in devices/i}).first().waitFor()
        await devices.close()
        await page.getByRole('button',{name:'Change password'}).click()
        await page.locator('#password-new').fill(password + '-updated')
        await page.locator('#password-confirm').fill(password + '-updated')
        await page.locator('button[type="submit"],input[type="submit"]').first().click()
        await page.waitForURL(app+'/settings/security')
        await page.getByRole('link',{name:'My account data',exact:true}).click()
        const download = page.waitForEvent('download')
        await page.getByRole('button',{name:'Download my account archive'}).click()
        const stream = await (await download).createReadStream()
        let contents = ''
        for await (const chunk of stream!) contents += chunk.toString()
        const records = contents.trim().split('\n').map(line=>JSON.parse(line))
        expect(records[0].provider.email).toBe(username+'@example.test')
        expect(records.at(-1)).toEqual({type:'complete'})
        expect(records.some(record=>record.type==='snapshot')).toBe(username==='approved')
        expect(records.some(record=>record.type==='file-part' && record.base64===data.toString('base64'))).toBe(username==='approved')
        await page.getByText('Close my account',{exact:true}).click()
        await page.getByLabel('Confirm your account email').fill(username+'@example.test')
        await page.getByRole('button',{name:'Request deletion',exact:true}).click()
        await page.getByText('Account deletion scheduled.',{exact:true}).waitFor()
        await maintenance.processDeletionRequests()
        await processAccountErasures(pool,identityAdmin)
        if (username==='approved') {
          await expect(workspaces.getCurrentIdentity(approved)).rejects.toMatchObject({code:'unauthenticated'})
          expect((await pool.query('SELECT id FROM draftmatter_workspaces WHERE id=$1',[privateId])).rowCount).toBe(0)
          const invalidated = await fetch(issuer+'/protocol/openid-connect/token',{method:'POST',body:new URLSearchParams({
            grant_type:'refresh_token',client_id:'draftmatter',refresh_token:refresh,
          })})
          expect(invalidated.status).toBe(400)
        }
        expect(await (await admin(base+'/users?exact=true&username='+username)).json()).toEqual([])
        expect((await pool.query('SELECT id FROM draftmatter_users WHERE email=$1 AND identity_issuer=$2',[username+'@example.test',issuer])).rowCount).toBe(0)
      } finally {await context.close()}
    }
    await workspaces.authorizeProject(successor,scope.workspaceId,scope.projectId,'edit')
    const retained = await persistence.load(scope)
    const reopened = new Y.Doc()
    Y.applyUpdate(reopened,retained.snapshot!)
    expect(reopened.getText('manuscript').toString()).toBe('Retained manuscript')
    reopened.destroy()
    expect(Buffer.from((await files.readPart(successor,scope,upload.id,1)).bytes)).toEqual(data)
  } finally {
    await browser.close()
    await frontend.close()
    server.close()
    await pool.end()
    await admin(base,'DELETE')
  }
}, 120000)

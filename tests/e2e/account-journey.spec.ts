import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const serviceUrl = 'https://sync.example.test'
const identityUrl = 'https://identity.example.test'
const publicOidc = { issuer: identityUrl, clientId: 'draftmatter-public', registrationEnabled: true }
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' }

/** Mock only the identity provider: the app still creates and consumes real PKCE transactions. */
async function mockIdentityProvider(page: Page | BrowserContext, expectedPrompt: 'create' | null = null) {
  await page.route(`${identityUrl}/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (url.pathname === '/.well-known/openid-configuration') return route.fulfill({ headers: cors, json: {
      issuer: identityUrl,
      authorization_endpoint: `${identityUrl}/authorize`,
      token_endpoint: `${identityUrl}/token`,
      end_session_endpoint: `${identityUrl}/logout`,
      code_challenge_methods_supported: ['S256'],
    } })
    if (url.pathname === '/authorize') {
      expect(url.searchParams.get('prompt')).toBe(expectedPrompt)
      expect(url.searchParams.get('code_challenge_method')).toBe('S256')
      expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
      const callback = new URL(url.searchParams.get('redirect_uri')!)
      callback.searchParams.set('state', url.searchParams.get('state')!)
      callback.searchParams.set('code', 'mock-authorization-code')
      // Playwright's WebKit adapter cannot fulfill a mocked 302 response.
      if (test.info().project.use.browserName === 'webkit') {
        return route.fulfill({ contentType: 'text/html', body: '<script>location.replace(' + JSON.stringify(callback.href) + ')</script>' })
      }
      return route.fulfill({ status: 302, headers: { location: callback.href } })
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(request.postData()!)
      expect(form.get('grant_type')).toBe('authorization_code')
      expect(form.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{64}$/)
      return route.fulfill({ headers: cors, json: { access_token: 'mock-account-token', id_token: 'mock-identity-hint', expires_in: 300 } })
    }
    if (url.pathname === '/logout') {
      expect(request.method()).toBe('POST')
      expect(url.search).toBe('')
      expect(new URLSearchParams(request.postData()!).get('id_token_hint')).toBe('mock-identity-hint')
      return route.fulfill({ contentType: 'text/html', body: 'Signed out of the mocked identity provider.' })
    }
    return route.abort()
  })
}

test('finds owned and shared papers, shows the signed-in identity and opens new-paper setup', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript((service) => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await mockIdentityProvider(page)
  await page.route(`${serviceUrl}/**`, async (route) => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const path = new URL(request.url()).pathname
    if (path === '/config') return route.fulfill({ headers, json: { oidc: { ...publicOidc, orcidLinkingEnabled: true } } })
    expect(request.headers().authorization).toBe('Bearer mock-account-token')
    if (path === '/api/workspaces/my-lab/members') {
      return route.fulfill({ headers, json: { members: [{ userId: 'ada', role: 'owner' }] } })
    }
    const response = path === '/api/session'
      ? { userId: 'ada', displayName: 'Ada Researcher', email: 'ada@example.test' }
      : path === '/api/workspaces'
        ? { workspaces: [
          { id: 'my-lab', name: 'My lab', role: 'owner', createdAt: '2026-11-17T12:00:00.000Z' },
          { id: 'colleague-lab', name: 'Colleague lab', role: 'viewer', createdAt: '2026-11-17T12:00:00.000Z' },
        ] }
        : path === '/api/workspaces/my-lab/projects'
          ? { projects: [{ id: 'owned', workspaceId: 'my-lab', name: 'My canopy manuscript', role: 'owner', createdAt: '2026-11-17T12:00:00.000Z' }] }
          : path === '/api/workspaces/colleague-lab/projects'
            ? { projects: [{ id: 'shared', workspaceId: 'colleague-lab', name: 'Shared drought manuscript', role: 'viewer', createdAt: '2026-11-17T12:00:00.000Z' }] }
            : null
    return route.fulfill({ status: response ? 200 : 404, headers, json: response ?? { error: 'Unexpected mocked endpoint' } })
  })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByLabel('Signed-in account', { exact: true })).toContainText('ada@example.test')
  const account = page.getByRole('button', { name: 'Account menu for Ada Researcher' })
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden()
  await account.click()
  const settings = page.getByRole('button', {name:'Settings',exact:true})
  await expect(settings).toHaveCSS('box-shadow','none')
  await expect(settings).toHaveCSS('border-top-width','0px')
  await page.locator('.dm-account-panel').screenshot({path:test.info().outputPath('account-menu.png')})
  await page.keyboard.press('Escape')
  await expect(account).toBeFocused()
  await account.click()
  await page.getByRole('button', {name:'Settings',exact:true}).click()
  await expect(page).toHaveURL(/settings\/profile$/)
  await page.getByRole('link', {name:'Password and connections'}).click()
  await expect(page.getByRole('link', { name: 'Connect your ORCID iD' })).toHaveAttribute('href', identityUrl + '/account/account-security/linked-accounts')
  await page.setViewportSize({width:390,height:844})
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({path:test.info().outputPath('security-mobile.png')})
  await page.goBack()
  await expect(page.getByRole('heading', {name:'Author profile'})).toBeVisible()
  await page.goBack()
  await page.setViewportSize({width:1440,height:960})
  const shared = page.locator('section', { has: page.getByRole('heading', { name: 'Shared with me', exact: true }) })
  await expect(shared.getByRole('button', { name: /Shared drought manuscript/ })).toBeVisible()
  const owned = page.locator('section', { has: page.getByRole('heading', { name: 'My drafts', exact: true }) })
  await expect(owned.getByRole('button', { name: /My canopy manuscript/ })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('signed-in-catalogue.png') })
  await page.getByRole('button', { name: 'New draft', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Where will this draft live?', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Choose a starting point', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Name the work', exact: true })).toBeVisible()
  await expect(page.getByLabel('Lead author', { exact: true })).toHaveValue('Ada Researcher')
  await expect(page.getByText('New private workspace', { exact: true })).toHaveCount(1)
  const workspaceSelect = page.getByRole('dialog', { name: 'Name the work', exact: true }).getByRole('combobox', { name: 'Workspace', exact: true })
  await expect(workspaceSelect).toHaveValue('')
  await expect(workspaceSelect.locator('option')).toHaveCount(2)
  await expect(workspaceSelect.locator('option[value="my-lab"]')).toHaveCount(1)
  await expect(workspaceSelect.locator('option[value="colleague-lab"]')).toHaveCount(0)
  await workspaceSelect.selectOption('my-lab')
  const wizard = page.getByRole('dialog', { name: 'Name the work', exact: true })
  await expect(wizard.getByText('Only you', { exact: true })).toBeVisible()
  await expect(wizard.getByRole('checkbox', { name: /Share this project/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Close new draft', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByLabel('Signed-in account', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  expect(errors).toEqual([])
})

test('can dismiss a workspace invitation without accepting it or connecting to the service', async ({ page }) => {
  const serviceRequests: string[] = []
  await page.route(`${serviceUrl}/**`, (route) => { serviceRequests.push(route.request().url()); return route.abort() })
  await page.goto(`/invite#dm-invite=test-invitation-secret&dm-service=${encodeURIComponent(serviceUrl)}`)
  await expect(page.getByRole('heading', { name: 'You have been invited to collaborate', exact: true })).toBeVisible()
  await expect(page.getByText('current and future papers and shared files', { exact: false })).toBeVisible()
  await expect(page.getByText('A project invitation does not create an alpha account.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Not now', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Welcome to DraftMatter', exact: true })).toBeVisible()
  await expect(page).not.toHaveURL(/dm-invite/)
  await expect(page.getByRole('heading', { name: 'You have been invited to collaborate', exact: true })).toHaveCount(0)
  expect(serviceRequests).toEqual([])
})

async function mockPendingAccount(target: BrowserContext | Page, orcidLinkingEnabled = false) {
  const apiRequests: string[] = []
  await target.route(`${serviceUrl}/**`, (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const path = new URL(request.url()).pathname
    if (path === '/config') {
      expect(request.headers().authorization).toBeUndefined()
      return route.fulfill({ headers: cors, json: { oidc: { ...publicOidc, orcidLinkingEnabled } } })
    }
    apiRequests.push(path)
    if (path === '/api/account/identity') return route.fulfill({headers:cors, json:{userId:'pending',displayName:'Pending Researcher'}})
    if (path === '/api/author-profile') return route.fulfill({headers:cors, json:{profile:null}})
    return route.fulfill({ status: 403, headers: cors, json: { error: { code: 'alpha_access_pending', message: 'Approval required.' } } })
  })
  return apiRequests
}

test('registers through the identity provider and keeps pending alpha accounts outside the catalogue', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript((service) => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await mockIdentityProvider(page)
  const apiRequests = await mockPendingAccount(page, true)
  await page.goto('/?signin=1')
  await expect(page.getByRole('status')).toHaveText('Your account is on the alpha waiting list. We’ll email you when access is granted.')
  await expect(page.getByRole('button', { name: 'New draft', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Try the example while you wait/ })).toHaveAttribute('href', '/demo')
  await expect.poll(() => apiRequests).toEqual(['/api/session', '/api/account/identity', '/api/author-profile'])
  expect(await page.evaluate(() => JSON.stringify({ local: Object.values(localStorage), session: Object.values(sessionStorage) }))).not.toMatch(/mock-account-token|mock-identity-hint/)
  await page.screenshot({ path: test.info().outputPath('alpha-pending-approval.png') })
  await page.getByRole('button', {name:/Account menu/}).click()
  await expect(page.getByRole('button', {name: /Workspaces/i})).toHaveCount(0)
  await page.getByRole('button', {name:'Settings',exact:true}).click()
  await page.getByRole('link', {name:'Password and connections'}).click()
  const orcidLink = page.getByRole('link', { name: 'Connect your ORCID iD' })
  await expect(orcidLink).toHaveAttribute('href', identityUrl + '/account/account-security/linked-accounts')
  await expect(orcidLink).toHaveAttribute('rel', /noreferrer/)
  await page.getByRole('button', {name:/Account menu/}).click()
  await page.getByRole('button', {name:'Sign out',exact:true}).click()
  await expect(page.getByText('Signed out of the mocked identity provider.')).toBeVisible()
  expect(errors).toEqual([])
})

test('pending authors can take the tour inside their example paper', async ({ page }) => {
  await page.addInitScript((service) => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await mockIdentityProvider(page)
  const requests = await mockPendingAccount(page, true)
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Awaiting an invitation' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'How to', exact: true })).toHaveCount(0)
  await expect.poll(() => requests).toEqual(['/api/session', '/api/account/identity', '/api/author-profile'])
  const before = [...requests]
  await page.getByRole('link', { name: /Try the example while you wait/ }).click()
  await expect(page.getByRole('heading', { name: 'Explore this paper' })).toBeVisible()
  await page.getByRole('button', { name: 'Skip guided tour' }).click()
  await page.getByRole('button', { name: 'Start guided tour' }).click()
  await expect(page.getByRole('heading', { name: 'Explore this paper' })).toBeVisible()
  await page.getByRole('button', { name: 'Skip guided tour' }).click()
  await expect(page.getByRole('textbox', { name: 'Rendered manuscript editor' })).toBeVisible()
  await expect(page).toHaveURL(/\/demo$/)
  expect(requests).toEqual(before)
})

test('continues sign-in when an email verification returns in a separate tab', async ({ page, context }) => {
  await context.addInitScript((service) => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  const apiRequests = await mockPendingAccount(context)
  const exchangedCodes: (string | null)[] = []
  context.on('request', (request) => {
    if (request.url() === `${identityUrl}/token` && request.method() === 'POST') {
      exchangedCodes.push(new URLSearchParams(request.postData()!).get('code'))
    }
  })

  await mockIdentityProvider(page)
  // Registration stays at the identity provider while the user opens their email.
  await page.route(`${identityUrl}/authorize?**`, (route) => route.fulfill({
    contentType: 'text/html', body: '<p>Check your email</p>',
  }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByText('Check your email')).toBeVisible()
  const registration = new URL(page.url())
  expect(registration.searchParams.get('prompt')).toBeNull()
  const registrationState = registration.searchParams.get('state')!
  expect(registrationState).toBeTruthy()
  const callback = new URL(registration.searchParams.get('redirect_uri')!)
  callback.searchParams.set('state', registrationState)
  callback.searchParams.set('code', 'email-verification-code')
  callback.searchParams.set('iss', identityUrl)

  const emailTab = await context.newPage()
  await emailTab.setViewportSize({ width: 390, height: 844 })
  await mockIdentityProvider(emailTab)
  await emailTab.goto(callback.href)
  const signIn = emailTab.getByRole('button', { name: 'Sign in to continue', exact: true })
  await expect(signIn).toBeInViewport({ ratio: 1 })
  await expect(emailTab.getByRole('status')).toBeInViewport({ ratio: 1 })
  await emailTab.screenshot({ path: test.info().outputPath('email-verification-new-tab.png') })
  await expect(emailTab).toHaveURL(registration.searchParams.get('redirect_uri')!)
  expect(exchangedCodes).toEqual([])
  expect(apiRequests).toEqual([])

  const authorizationRequest = emailTab.waitForRequest((request) => new URL(request.url()).pathname === '/authorize')
  await signIn.click()
  const fresh = new URL((await authorizationRequest).url())
  expect(fresh.searchParams.get('state')).toBeTruthy()
  expect(fresh.searchParams.get('state')).not.toBe(registrationState)
  await expect(emailTab.getByRole('heading', { name: 'Awaiting an invitation', exact: true })).toBeVisible()
  await expect(emailTab.getByRole('link', { name: /ORCID/ })).toHaveCount(0)
  expect(exchangedCodes).toEqual(['mock-authorization-code'])
  await expect.poll(() => apiRequests).toEqual(['/api/session', '/api/account/identity', '/api/author-profile'])
})

test('pending author connects Zenodo after registration and can disconnect later', async ({page, context}) => {
  await page.addInitScript(service => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await mockIdentityProvider(page)
  await mockPendingAccount(page, true)
  let connected = false
  let completions = 0
  await page.route(serviceUrl + '/api/account/zenodo**', async route => {
    const headers = {...cors, 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS'}
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({status: 204, headers})
    expect(request.headers().authorization).toBe('Bearer mock-account-token')
    const endpoint = new URL(request.url()).pathname
    if (endpoint.endsWith('/connect')) {
      const url = new URL('https://zenodo.org/oauth/authorize')
      url.searchParams.set('redirect_uri', new URL('/settings/zenodo/callback', page.url()).href)
      url.searchParams.set('state', 'isolated-test-state')
      return route.fulfill({headers, json: {url: url.href}})
    }
    if (endpoint.endsWith('/complete')) {
      expect(request.postDataJSON()).toEqual({state: 'isolated-test-state', code: 'test-zenodo-code'})
      connected = true; completions++
    }
    if (request.method() === 'DELETE') connected = false
    return route.fulfill({headers, json: {available: true, connected, environment: 'production'}})
  })
  await context.route('https://zenodo.org/oauth/authorize**', route => {
    const params = new URL(route.request().url()).searchParams
    const callback = new URL(params.get('redirect_uri')!)
    callback.searchParams.set('code', 'test-zenodo-code'); callback.searchParams.set('state', params.get('state')!)
    return route.fulfill({contentType:'text/html', body: '<a href="' + callback.href + '">Authorize DraftMatter</a>'})
  })
  await page.goto('/')
  await page.getByRole('button', {name:'Sign in',exact:true}).click()
  await expect(page.getByRole('heading', {name:'Awaiting an invitation'})).toBeVisible()
  await page.getByRole('link', {name:'Connect Zenodo in settings'}).click()
  const popup = context.waitForEvent('page')
  await page.getByRole('button', {name:'Connect Zenodo',exact:true}).click()
  await (await popup).getByRole('link', {name:'Authorize DraftMatter'}).click()
  await expect(page.getByRole('button', {name:'Disconnect Zenodo'})).toBeEnabled()
  await page.getByRole('link', {name:'Author profile'}).click()
  await page.getByRole('link', {name:'Password and connections'}).click()
  await page.getByRole('button', {name:'Disconnect Zenodo'}).click()
  await expect(page.getByRole('button', {name:'Connect Zenodo',exact:true})).toBeEnabled()
  expect(completions).toBe(1)
})

test('editor obtains Zenodo consent on first use and publishes only after an explicit click', async ({page, context}) => {
  await page.addInitScript(service => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await mockIdentityProvider(page)
  let connected = false, publications = 0
  await page.route(serviceUrl + '/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors})
    if (path === '/config') return route.fulfill({headers: cors, json: {oidc: publicOidc}})
    expect(request.headers().authorization).toBe('Bearer mock-account-token')
    let json: unknown
    if (path === '/api/session') json = {userId:'ada', displayName:'Ada', email:'ada@example.test'}
    else if (path === '/api/workspaces') json = {workspaces: []}
    else if (path === '/api/account/zenodo/connect') {
      const url = new URL('https://zenodo.org/oauth/authorize')
      url.searchParams.set('redirect_uri', new URL('/settings/zenodo/callback', page.url()).href)
      url.searchParams.set('state', 'test-publish-state')
      json = {url: url.href}
    } else if (path === '/api/account/zenodo/complete') {
      expect(request.postDataJSON()).toEqual({state:'test-publish-state',code:'test-authorization'})
      connected = true; json = {connected}
    } else if (path === '/api/account/zenodo') json = {available: true, connected, environment:'production'}
    else if (path === '/api/account/zenodo/publish') {
      expect(connected).toBeTruthy()
      const {html, projectArchive} = request.postDataJSON()
      expect(html).toMatch(/^<!doctype html>/)
      const source = Buffer.from(projectArchive, 'base64').toString('utf8')
      for (const copy of [html, source]) {
        // The figure's alt text independently uses the original phrase.
        expect(copy).toContain('for 22 of 35 when cases that required help from the original authors were included')
        expect(copy).not.toContain('for 22 of 35 when assistance was included')
        expect(copy).not.toContain('.dm-proposal')
        expect(copy).not.toContain('.draftmatter-reviews')
      }
      publications++
      json = {doi:'10.5281/zenodo.42',record:'https://zenodo.org/records/42', reader:'https://papers.example.test/10.5281/zenodo.42'}
    } else return route.fulfill({status:404,headers:cors,json:{}})
    return route.fulfill({headers:cors,json})
  })
  await context.route('https://zenodo.org/oauth/authorize**', route => {
    const callback = new URL(new URL(route.request().url()).searchParams.get('redirect_uri')!)
    callback.searchParams.set('state','test-publish-state'); callback.searchParams.set('code','test-authorization')
    return route.fulfill({contentType:'text/html', body:'<a href="' + callback.href + '">Authorize DraftMatter</a>'})
  })
  await page.goto('/')
  await page.getByRole('button', {name:'Sign in',exact:true}).click()
  await expect(page.getByRole('heading', {name:'Drafts',exact:true})).toBeVisible()
  await page.evaluate(() => { history.pushState({}, '', '/?example=complete'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.getByRole('button', {name:'Export',exact:true}).click()
  await page.getByRole('checkbox', {name:/Require current/}).uncheck()
  await page.getByRole('button', {name:/Publish to Zenodo/}).click()
  const dialog = page.getByRole('dialog', {name:'Publish a preprint'})
  const popup = context.waitForEvent('page')
  await dialog.getByRole('button', {name:'Connect Zenodo'}).click()
  await (await popup).getByRole('link', {name:'Authorize DraftMatter'}).click()
  await expect(dialog.getByRole('button', {name:'Publish preprint'})).toBeDisabled()
  await expect(dialog).toContainText('1 pending suggestion')
  const consent = dialog.getByRole('checkbox', {name:/Include pending suggestions/})
  await consent.check()
  await dialog.getByRole('button', {name:'Clear selection'}).click()
  await expect(dialog.locator('.zenodo-metadata')).toContainText('PDF and HTML')
  await expect(consent).not.toBeChecked()
  await dialog.getByRole('button', {name:'Select suggested only'}).click()
  await expect(dialog.getByRole('checkbox', {name:/^README\.md/})).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', {name:/data\/outcomes.csv/})).toBeChecked()
  await dialog.getByRole('button', {name:'Select all non-sensitive'}).click()
  await expect(dialog.getByRole('checkbox', {name:/^README\.md/})).toBeChecked()
  await expect(dialog.locator('.zenodo-metadata')).toContainText('PDF, HTML and project.zip')
  await dialog.getByRole('button', {name:'Preview publication'}).click()
  await expect(page.frameLocator('iframe[title="Publication preview"]').getByText('Preprint · Version 1')).toBeVisible()
  await page.getByRole('button', {name:'Close preview'}).click()
  await consent.check()
  await expect(dialog.getByRole('button', {name:'Publish preprint'})).toBeEnabled()
  expect(publications).toBe(0)
  await dialog.getByRole('button', {name:'Publish preprint'}).click()
  await expect(page.getByRole('dialog', {name:'Preprint published'})).toContainText('10.5281/zenodo.42')
  expect(publications).toBe(1)
})

const title = 'Unpublished field trial from Alice'
const privateText = 'Unpublished measurements known only to Alice'

async function mockPrivateCatalogue(page: Page, currentUser: () => string) {
  await page.addInitScript(service => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await mockIdentityProvider(page)
  await page.route(serviceUrl + '/**', async route => {
    const user = currentUser()
    const path = new URL(route.request().url()).pathname
    if (route.request().method() === 'OPTIONS') return route.fulfill({status:204, headers:cors})
    const workspace = {id:user, name:user + ' workspace', role:'owner', createdAt:'2026-01-01T00:00:00Z'}
    const json = path === '/config' ? {oidc:publicOidc}
      : path === '/api/session' ? {userId:user, displayName:user, email:user+'@example.test'}
      : path === '/api/workspaces' ? {workspaces:[workspace]}
      : path === '/api/workspaces/'+user+'/projects' ? {projects:user === 'alice'
        ? [{id:'private-paper', workspaceId:user, name:title, role:'owner', createdAt:workspace.createdAt}] : []}
      : null
    return route.fulfill({status:json ? 200 : 404,headers:cors,json:json ?? {error:'Unavailable'}})
  })
  await page.goto('/')
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await expect(page.getByLabel('Signed-in account',{exact:true})).toContainText(currentUser() + '@example.test')
}

async function editPrivateManuscript(page: Page) {
  await page.getByLabel('My drafts').getByRole('button',{name:new RegExp(title)}).click()
  await page.getByRole('button',{name:'Close collaboration'}).click()
  const editor = page.getByRole('textbox',{name:'Rendered manuscript editor'})
  await editor.click()
  await page.keyboard.insertText(privateText)
  await expect(editor).toContainText(privateText)
}

test('locks another tab offline on sign-out and checks the account again after browser history navigation', async ({ page, context }) => {
  let user = 'alice'
  await mockPrivateCatalogue(page, () => user)
  await editPrivateManuscript(page)
  const second = await context.newPage()
  await mockPrivateCatalogue(second, () => user)
  await expect(page.getByRole('textbox',{name:'Rendered manuscript editor'})).toContainText(privateText)
  // Only the second tab can reach the identity service. The editor must lock locally.
  await page.route('**/*', route => route.abort('internetdisconnected'))
  await second.getByRole('button',{name:/Account menu/}).click()
  await second.getByRole('button',{name:'Sign out',exact:true}).click()
  await expect(second.getByText('Signed out of the mocked identity provider.')).toBeVisible()
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeVisible()
  await expect(page.locator('.draftmatter-editor-route')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(privateText)
  await expect(page.locator('body')).not.toContainText(title)
  expect(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]))).not.toContain(privateText)
  await page.unroute('**/*')
  user = 'bob'
  await second.goto('/')
  await second.getByRole('button',{name:'Sign in',exact:true}).click()
  await expect(second.getByLabel('Signed-in account',{exact:true})).toContainText('bob@example.test')
  await page.bringToFront()
  await page.goBack()
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await expect(page.getByLabel('Signed-in account',{exact:true})).toContainText('bob@example.test')
  await expect(page.locator('body')).not.toContainText(privateText)
  await expect(page.locator('body')).not.toContainText(title)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(privateText)
  await expect(page.getByRole('region',{name:'Recover unsaved edits'})).toHaveCount(0)
})

for (const returningUser of ['alice', 'bob']) {
  test('recovers interrupted work only for the original account when signing back in as ' + returningUser, async ({ page, context }) => {
    let user = 'alice'
    // The popup is a new page. Reuse the normal mocked provider for its redirect.
    await mockIdentityProvider(context)
    await mockPrivateCatalogue(page, () => user)
    await editPrivateManuscript(page)
    const second = await context.newPage()
    await mockPrivateCatalogue(second, () => user)
    await second.getByRole('button', { name: /Account menu/ }).click()
    await second.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(second.getByText('Signed out of the mocked identity provider.')).toBeVisible()
    const recover = page.getByRole('button', { name: 'Sign in to recover edits' })
    await expect(recover).toBeVisible()
    await expect(page.locator('body')).not.toContainText(privateText)
    await expect(page.locator('body')).not.toContainText(title)
    user = returningUser
    await recover.click()
    await expect(page.getByLabel('Signed-in account', { exact: true })).toContainText(user + '@example.test')
    const recovery = page.getByRole('region', { name: 'Recover unsaved edits' })
    if (user === 'alice') {
      await recovery.locator('summary').first().click()
      await expect(recovery.getByRole('textbox').first()).toHaveValue(new RegExp(privateText))
    } else {
      await expect(recovery).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText(title)
      await expect(page.locator('body')).not.toContainText(privateText)
    }
    expect(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]))).not.toContain(privateText)
  })
}

test('replacing the signed-in account locks all older manuscript tabs without another logout', async ({ page, context }) => {
  await mockPrivateCatalogue(page, () => 'alice')
  await editPrivateManuscript(page)
  const second = await context.newPage()
  await mockPrivateCatalogue(second, () => 'bob')
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeVisible()
  await expect(page.locator('.draftmatter-editor-route')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(privateText)
  await expect(second.getByLabel('Signed-in account',{exact:true})).toContainText('bob@example.test')
})

test('keeps a shared manuscript out of the next account in the same browser', async ({page}) => {
  let user = 'alice'
  await mockPrivateCatalogue(page, () => user)
  await editPrivateManuscript(page)
  await page.getByRole('button',{name:'DraftMatter home'}).click()
  await page.getByRole('button',{name:/Account menu/}).click()
  await page.getByRole('button',{name:'Sign out',exact:true}).click()
  await expect(page.getByText('Signed out of the mocked identity provider.')).toBeVisible()
  user = 'bob'
  await page.goto('/')
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await expect(page.getByLabel('Signed-in account',{exact:true})).toContainText('bob@example.test')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(privateText)
  await page.evaluate(() => { history.pushState({}, '', '/workspace/alice/project/private-paper'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByRole('heading',{name:'Manuscript unavailable'})).toBeVisible()
  await page.evaluate(() => { history.pushState({}, '', '/draft'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByText(privateText,{exact:true})).toHaveCount(0)
  expect(await page.evaluate(() => location.pathname)).toBe('/draft')
})

test('browses workspaces and checks effective paper access from Home and the account menu', async ({ page }) => {
  const calls: string[] = []
  const createdAt = '2026-11-17T12:00:00.000Z'
  const lin = { userId: 'lin', displayName: 'Lin Green', workspaceRole: 'commenter', projectRole: undefined as string | undefined, effectiveRole: 'commenter' }
  const linWater = { ...lin }
  const expiresInMs = 7 * 24 * 60 * 60_000
  const invitation = {
    id: 'invite-1', workspaceId: 'canopy', createdBy: 'ada', email: 'alex@example.test', role: 'commenter',
    createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
  }
  const invitationsPath = '/api/workspaces/canopy/invitations'
  let pending = false
  const reviewerPath = '/api/workspaces/canopy/projects/forest/reviewer-invitations'
  const fileVersion = (id: string, size: number) => ({
    id, path: 'data/canopy.csv', size, mediaType: 'text/csv', createdAt, createdBy: 'ada', chunkSize: 8 * 1024 * 1024,
    parts: [{ partNumber: 1, size, sha256: 'a'.repeat(64) }],
  })
  const currentFile = fileVersion('file-current', 5120)
  const reviewer = {
    ...invitation, id: 'guest-1', projectId: 'forest', email: 'pat@example.test', accessDays: 14, fileIds: [currentFile.id],
  }
  let reviewPending = false
  const responses: Record<string, unknown> = {
    '/config': { oidc: publicOidc },
    '/api/session': { userId: 'ada', displayName: 'Ada Researcher', email: 'ada@example.test' },
    '/api/workspaces': { workspaces: [
      { id: 'canopy', name: 'Canopy research', role: 'owner', createdAt },
      { id: 'forest-lab', name: 'Forest lab', role: 'viewer', createdAt },
      { id: 'nursery', name: 'Nursery', role: 'owner', createdAt },
    ] },
    '/api/workspaces/canopy/projects': { projects: [
      { id: 'forest', workspaceId: 'canopy', name: 'Forest canopy recovery', role: 'owner', createdAt },
      { id: 'water', workspaceId: 'canopy', name: 'Water use in dry forests', role: 'owner', createdAt },
    ] },
    '/api/workspaces/canopy/projects/forest/access': { access: [
      { userId: 'ada', workspaceRole: 'owner', effectiveRole: 'owner', displayName: 'Ada Researcher' },
      { userId: 'sam', workspaceRole: 'editor', projectRole: 'viewer', effectiveRole: 'viewer', displayName: 'Sam Lee' },
      lin,
    ] },
    '/api/workspaces/canopy/projects/forest/files': {
      files: [fileVersion('file-old', 1024), currentFile], uploads: [],
      heads: [{ path: currentFile.path, versionId: currentFile.id, deleted: false }],
      quota: { usedBytes: 6144, limitBytes: 1_000_000_000, reservedBytes: 0 },
    },
    '/api/workspaces/canopy/projects/water/reviewer-invitations': { invitations: [] },
    '/api/workspaces/canopy/projects/water/access': { access: [
      { userId: 'ada', workspaceRole: 'owner', effectiveRole: 'owner', displayName: 'Ada Researcher' },
      { userId: 'sam', workspaceRole: 'editor', effectiveRole: 'editor', displayName: 'Sam Lee' },
      linWater,
    ] },
    '/api/workspaces/forest-lab/projects': { projects: [
      { id: 'seed', workspaceId: 'forest-lab', name: 'Seedling recruitment', role: 'commenter', participantCount: 3, createdAt },
    ] },
    '/api/workspaces/forest-lab/projects/seed/review-participants': { participants: [
      { userId: 'jose', displayName: 'José Silva', role: 'owner' }, { userId: 'ada', role: 'commenter' },
    ] },
    '/api/workspaces/nursery/projects': { projects: [] },
    '/api/workspaces/nursery/members': { members: [{ workspaceId: 'nursery', userId: 'ada', role: 'owner', joinedAt: createdAt }] },
  }
  await page.addInitScript(service => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await mockIdentityProvider(page)
  await page.route(serviceUrl + '/**', async route => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS' } })
    const path = new URL(request.url()).pathname
    calls.push(path)
    if (path === invitationsPath && request.method() === 'GET') {
      return route.fulfill({ headers: cors, json: { invitations: pending ? [invitation] : [] } })
    }
    if (path === invitationsPath && request.method() === 'POST') {
      expect(request.postDataJSON()).toEqual({ email: invitation.email, role: invitation.role, expiresInMs })
      pending = true
      return route.fulfill({ status: 201, headers: cors, json: { invitation, token: 'mock-member-invite' } })
    }
    if (path === invitationsPath + '/' + invitation.id && request.method() === 'DELETE') {
      pending = false
      return route.fulfill({ status: 204, headers: cors })
    }
    if (path === reviewerPath && request.method() === 'GET') {
      return route.fulfill({ headers: cors, json: { invitations: reviewPending ? [reviewer] : [] } })
    }
    if (path === reviewerPath && request.method() === 'POST') {
      expect(request.postDataJSON()).toEqual({ email: reviewer.email, accessDays: reviewer.accessDays, fileIds: [currentFile.id] })
      reviewPending = true
      return route.fulfill({ status: 201, headers: cors, json: { invitation: reviewer, token: 'review.test-secret' } })
    }
    if (path === reviewerPath + '/' + reviewer.id && request.method() === 'DELETE') {
      reviewPending = false
      return route.fulfill({ status: 204, headers: cors })
    }
    if (path === '/api/workspaces/canopy/members/lin' && request.method() === 'POST') {
      const { role } = request.postDataJSON()
      for (const access of [lin, linWater]) {
        access.workspaceRole = role
        access.effectiveRole = access.projectRole ?? role
      }
      return route.fulfill({ headers: cors, json: { userId: 'lin', workspaceId: 'canopy', role, joinedAt: createdAt } })
    }
    if (path === '/api/workspaces/canopy/projects/forest/access/lin' && ['POST', 'DELETE'].includes(request.method())) {
      lin.projectRole = request.method() === 'DELETE' ? undefined : request.postDataJSON().role
      lin.effectiveRole = lin.projectRole ?? lin.workspaceRole
      return route.fulfill({ headers: cors, json: lin })
    }
    return route.fulfill({ status: responses[path] ? 200 : 404, headers: cors, json: responses[path] ?? { error: 'Unexpected endpoint' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Browse workspaces' }).click()
  await expect(page.getByRole('heading', { name: 'Workspaces', exact: true })).toBeVisible()
  await expect(page.getByText('Current and future members', { exact: false })).toBeVisible()
  const sam = page.getByRole('row', { name: /Sam Lee/ })
  await expect(page.getByRole('row', { name: /Ada Researcher/ }).getByRole('combobox')).toHaveCount(0)
  await expect(sam.getByRole('combobox').first()).toHaveValue('editor')
  await expect(sam.getByRole('combobox').last()).toHaveValue('viewer')
  const workspaceRole = page.getByRole('combobox', { name: 'Workspace role for Lin Green' })
  const paperRole = page.getByRole('combobox', { name: 'Paper role for Lin Green' })
  await expect(workspaceRole).toHaveValue('commenter')
  await expect(paperRole).toHaveValue('inherit')
  await page.screenshot({path:test.info().outputPath('workspaces-desktop.png')})
  const inviteMember = page.getByRole('button', { name: 'Invite member' })
  const dialog = page.getByRole('dialog', { name: 'Invite member' })
  const email = dialog.getByLabel('Invitee email')
  const role = dialog.getByRole('combobox', { name: 'Role' })
  const create = dialog.getByRole('button', { name: 'Create invitation' })
  await inviteMember.click()
  await expect(create).toBeDisabled()
  await email.fill(invitation.email)
  await role.selectOption(invitation.role)
  await expect(create).toBeEnabled()
  await page.screenshot({path:test.info().outputPath('workspaces-invite.png')})
  await create.click()
  const link = dialog.getByLabel('Invitation link')
  await expect(link).toHaveValue(/\/invite#dm-invite=mock-member-invite&/)
  await expect(dialog.getByText(/No email has been sent/)).toBeVisible()
  await page.screenshot({path:test.info().outputPath('workspaces-invite-ready.png')})
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(inviteMember).toBeFocused()
  await inviteMember.click()
  const revoke = dialog.getByRole('button', { name: /Revoke/ })
  await expect(revoke).toBeVisible()
  await expect(link).toHaveCount(0)
  await revoke.click()
  await expect(revoke).toHaveCount(0)
  expect(pending).toBe(false)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  const inviteReviewer = page.getByRole('button', { name: 'Invite reviewer', exact: true })
  const reviewDialog = page.getByRole('dialog', { name: 'Invite reviewer' })
  const createReview = reviewDialog.getByRole('button', { name: 'Create review invitation' })
  const reviewLink = reviewDialog.getByLabel('Invitation link')
  const fillReview = async () => {
    await inviteReviewer.click()
    await expect(reviewDialog.getByLabel('Review scope')).toContainText('Forest canopy recovery')
    await expect(createReview).toBeDisabled()
    await expect(reviewDialog.getByRole('combobox', { name: 'Role' })).toHaveCount(0)
    await expect(reviewDialog.getByText(/any signed-in/i)).toHaveCount(0)
    await reviewDialog.getByLabel('Reviewer email').fill(reviewer.email)
    const duration = reviewDialog.getByRole('combobox', { name: 'Access for' })
    await expect(duration).toHaveValue('30')
    await duration.selectOption(String(reviewer.accessDays))
    await reviewDialog.locator('summary').filter({ hasText: 'Additional files' }).click()
    await expect(reviewDialog.getByRole('checkbox')).toHaveCount(1)
    const shareFile = reviewDialog.getByRole('checkbox', { name: /data\/canopy\.csv/ })
    await expect(shareFile).not.toBeChecked()
    await shareFile.check()
    await expect(createReview).toBeEnabled()
  }
  await fillReview()
  await page.screenshot({path:test.info().outputPath('reviewer.png')})
  await createReview.click()
  await expect(reviewLink).toHaveValue(/\/invite#dm-invite=review\.test-secret&/)
  expect(reviewPending).toBe(true)
  await reviewDialog.getByRole('button', { name: 'Done' }).click()
  await expect(reviewDialog).toHaveCount(0)
  await expect(page.getByText(reviewer.email, { exact: true })).toBeVisible()
  await paperRole.selectOption('commenter')
  await expect(paperRole).toHaveValue('commenter')
  await workspaceRole.selectOption('editor')
  await expect(workspaceRole).toHaveValue('editor')
  await expect(paperRole).toHaveValue('commenter')
  await page.getByRole('button', { name: /^Water use/ }).click()
  await expect(sam.getByRole('combobox').last()).toHaveValue('inherit')
  await expect(page.getByText(reviewer.email, { exact: true })).toHaveCount(0)
  await expect(paperRole).toHaveValue('inherit')
  await expect(paperRole.locator('option:checked')).toHaveText('Use workspace (Editor)')
  await page.getByRole('button', { name: /^Forest canopy/ }).click()
  await expect(paperRole).toHaveValue('commenter')
  await expect(page.getByText(reviewer.email, { exact: true })).toBeVisible()
  await inviteReviewer.click()
  await expect(reviewLink).toHaveCount(0)
  const revokeReview = reviewDialog.getByRole('button', { name: 'Revoke review access for ' + reviewer.email })
  await revokeReview.click()
  await expect(revokeReview).toHaveCount(0)
  expect(reviewPending).toBe(false)
  await page.keyboard.press('Escape')
  await expect(reviewDialog).toHaveCount(0)
  await paperRole.selectOption('inherit')
  await expect(paperRole).toHaveValue('inherit')
  await expect(paperRole.locator('option:checked')).toHaveText('Use workspace (Editor)')
  await page.getByRole('button', { name: /^Forest lab/ }).click()
  await expect(page).toHaveURL(/workspaces\/forest-lab$/)
  await expect(page.getByText('Viewer in this workspace')).toBeVisible()
  await expect(page.getByText('Commenter on this paper')).toBeVisible()
  await expect(page.getByText(/Only workspace owners/)).toContainText('3 members have access')
  await expect(page.getByRole('row', { name: /José Silva/ })).toBeVisible()
  await expect(page.getByText(/Only workspace owners/)).toContainText('viewers')
  await expect(sam).toHaveCount(0)
  await expect(page.locator('table select')).toHaveCount(0)
  await expect(inviteMember).toHaveCount(0)
  await expect(inviteReviewer).toHaveCount(0)
  expect(calls.filter(path => path.startsWith('/api/workspaces/forest-lab/') && /\/(access|members|invitations|reviewer-invitations)$/.test(path))).toEqual([])
  await page.screenshot({path:test.info().outputPath('workspaces-viewer.png')})
  await page.setViewportSize({width:390,height:844})
  const workspace = page.getByRole('combobox', { name: 'Workspace', exact: true })
  await workspace.selectOption('nursery')
  await expect(page.getByText('No papers in this workspace yet.')).toBeVisible()
  await expect(page.getByRole('row', { name: /Ada Researcher/ })).toBeVisible()
  await expect(inviteMember).toBeEnabled()
  await expect(inviteReviewer).toHaveCount(0)
  await workspace.selectOption('canopy')
  await expect(sam.getByRole('combobox').last()).toHaveValue('viewer')
  await workspaceRole.selectOption('commenter')
  await expect(paperRole.locator('option:checked')).toHaveText('Use workspace (Commenter)')
  await page.screenshot({path:test.info().outputPath('workspaces-mobile.png'), fullPage:true})
  await page.getByRole('button', { name: /^Forest canopy/ }).click()
  await expect(sam).toBeInViewport()
  await page.screenshot({path:test.info().outputPath('workspaces-mobile-access.png')})
  await fillReview()
  await page.screenshot({path:test.info().outputPath('reviewer-mobile.png')})
  await page.setViewportSize({width:320,height:680})
  expect(await reviewDialog.evaluate(el => {
    const { left, right } = el.getBoundingClientRect()
    return el.scrollWidth <= el.clientWidth && left >= 0 && right <= window.innerWidth
  })).toBe(true)
  await page.keyboard.press('Escape')
  await expect(reviewDialog).toHaveCount(0)
  await page.setViewportSize({width:390,height:844})
  await inviteMember.click()
  await email.fill(invitation.email)
  await role.selectOption(invitation.role)
  await expect(create).toBeEnabled()
  await page.screenshot({path:test.info().outputPath('workspaces-invite-mobile.png')})
  await page.setViewportSize({width:320,height:680})
  expect(await dialog.evaluate(el => {
    const { left, right } = el.getBoundingClientRect()
    return el.scrollWidth <= el.clientWidth && left >= 0 && right <= window.innerWidth
  })).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(await page.locator('main').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320)
  await page.screenshot({path:test.info().outputPath('workspaces-narrow.png')})
  await paperRole.selectOption('editor')
  await expect(paperRole).toHaveValue('editor')
  await expect(workspaceRole).toHaveValue('commenter')
  await page.getByRole('button', { name: /Drafts/ }).click()
  await page.getByRole('button', { name: 'Account menu for Ada Researcher' }).click()
  await page.getByRole('button', { name: 'Workspaces', exact: true }).click()
  await page.getByRole('button', { name: 'Open Forest canopy recovery' }).click()
  await expect(page).toHaveURL(/workspace\/canopy\/project\/forest$/)
})

test('downloads a working archive without opening the editor and requires the exact title to erase the online copy', async ({page})=>{
  const Y = await import('yjs')
  const { CollaborativeDocument } = await import('../../src/sharedEditor/collaboration')
  const doc = CollaborativeDocument.fromPortableSource('# Private study\n\nField notes.\n')
  const archive = [
    {type:'project',revision:'v1',heads:[]},
    {type:'update',sequence:'1',base64:Buffer.from(Y.encodeStateAsUpdate(doc.doc)).toString('base64')},
    {type:'complete'},
  ].map(row=>JSON.stringify(row)).join('\n')
  doc.destroy()
  await mockPrivateCatalogue(page,()=> 'alice')
  const calls:unknown[]=[]
  await page.route(serviceUrl+'/api/workspaces/alice/projects/private-paper/**',route=>{
    if (route.request().method()==='OPTIONS') return route.fulfill({status:204,headers:cors})
    if (route.request().url().endsWith('/archive')) return route.fulfill({headers:cors,body:archive})
    if (route.request().url().endsWith('/revision')) return route.fulfill({headers:cors,json:{revision:'v1'}})
    calls.push(route.request().postDataJSON())
    return route.fulfill({headers:cors,json:{ok:true}})
  })
  const manage = page.getByLabel('My drafts').getByRole('button',{name:'Manage paper'})
  await manage.click()
  const modal = page.getByRole('dialog')
  const downloading = page.waitForEvent('download')
  await modal.getByText('Download private ZIP').click()
  const zip = await downloading
  expect(zip.suggestedFilename()).toBe('private-paper-backup.zip')
  const bytes = await (await import('node:fs/promises')).readFile(await zip.path())
  expect(bytes.includes(Buffer.from('Field notes.'))).toBe(true)
  expect(bytes.includes(Buffer.from('history.ndjson'))).toBe(true)
  await modal.getByText('Delete online copy…').click()
  await modal.getByRole('checkbox').check()
  const confirm = modal.getByRole('button',{name:'Delete permanently',exact:true})
  const field = modal.getByRole('textbox')
  await field.fill(title.toLowerCase())
  await expect(confirm).toBeDisabled()
  await field.fill(title)
  await expect(confirm).toBeEnabled()
  await page.keyboard.press('Escape')
  expect(calls).toHaveLength(0)
  await manage.click()
  await modal.getByText('Delete permanently…').click()
  await expect(field).toBeEmpty()
  await field.fill(title)
  await expect(confirm).toBeDisabled()
  await modal.getByRole('checkbox').check()
  await confirm.click()
  await expect(modal).toContainText('Online paper deleted')
  expect(calls).toEqual([{action:'delete',title,revision:'v1'}])
})

import { expect, test } from '@playwright/test'

const serviceUrl = 'https://sync.example.test'

for (const width of [1440, 1080, 390]) {
  test(`gives hosted guests clear account actions without device setup at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 })
    const errors: string[] = []
    const serviceRequests: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript((service) => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
    await page.route(`${serviceUrl}/**`, (route) => {
      serviceRequests.push(route.request().url())
      expect(route.request().headers().authorization).toBeUndefined()
      if (new URL(route.request().url()).pathname === '/config') return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { oidc: { registrationEnabled: false } } })
      return route.abort()
    })

    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Welcome to DraftMatter', exact: true })).toBeVisible()
    const signIn = page.locator('.home-app-heading-actions').getByRole('button', { name: 'Sign in', exact: true })
    await expect(signIn).toBeEnabled()
    await expect(signIn).toBeInViewport()
    const desktopDownload = page.getByRole('link', { name: 'Download desktop app', exact: true })
    await expect(desktopDownload).toBeInViewport()
    await expect(desktopDownload).toHaveAttribute('href', 'https://www.draftmatter.eu/#download')
    await expect(page.getByRole('button', { name: 'Register', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Settings & account', exact: true })).toHaveCount(0)
    await expect(page.locator('#home-setup')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Collaboration account setup', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'How to', exact: true })).toHaveCount(0)
    const demo = page.locator('.home-app-heading-actions').getByRole('link', { name: 'Try it', exact: true })
    await expect(demo).toHaveAttribute('href', '/demo')
    await expect(demo).toBeInViewport()
    await page.evaluate(async () => { await document.fonts.ready })

    const account = page.getByRole('region', { name: 'Alpha access', exact: true })
    const notice = account.locator('.alpha-account-notice')
    await expect(notice).toContainText('Keep independent backups')
    await account.screenshot({ path: test.info().outputPath(`home-alpha-access-${width}.png`) })

    const cardBounds = await account.boundingBox()
    const noticeBounds = await notice.boundingBox()
    expect(cardBounds).not.toBeNull()
    expect(noticeBounds).not.toBeNull()
    // Account information must use the readable content width, including mobile.
    expect(noticeBounds!.width).toBeGreaterThan(cardBounds!.width * 0.75)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    for (const name of ['Legal notice', 'Privacy policy', 'Terms of use']) {
      await expect(notice.getByRole('link', { name, exact: true })).toBeVisible()
    }
    await page.screenshot({ path: test.info().outputPath(`home-guest-${width}.png`), fullPage: true })

    await notice.getByRole('link', { name: 'Terms of use', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Terms of use', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Welcome to DraftMatter', exact: true })).toBeVisible()
    await signIn.scrollIntoViewIfNeeded()
    await expect(signIn).toBeEnabled()
    await expect(signIn).toBeInViewport()
    if (width === 390 || width === 1440) {
      const requestCount = serviceRequests.length
      await demo.click()
      await expect(page).toHaveURL(/\/demo$/)
      await expect(page.getByRole('textbox', { name: 'Rendered manuscript editor' })).toBeVisible({ timeout: 30_000 })
      const tour = page.locator('.example-tour')
      await expect(tour.getByRole('heading')).toHaveText('Explore this paper')
      await expect(page.getByRole('button', { name: 'Start guided tour' })).toHaveCount(0)
      for (const title of [
        'Find any tool in seconds',
        'Write a section',
        'Add an author',
        'Add a citation',
        'Find Insert in the writing tools',
        'Add figures, tables, and equations',
        'Find your project files',
        'Find text in the manuscript',
        'Find focus mode',
        'Write in focus mode',
        'Leave focus mode',
        'Review changes and comments',
        'Turn on Track changes',
        'Read a suggested edit',
        'Accept or reject a suggestion',
        'Find manuscript history',
        'Revisit an earlier version',
        'Preview an earlier draft',
        'Compare the two versions',
        'Open Code & computation',
        'Make a local project copy',
        'Reuse code with a setup cell',
        'Insert a reproducible result',
        'Find the manuscript code blocks',
        'Inspect the Python source',
        'Find the same table in the paper',
        'Edit the table details',
        'Open the code from the table',
        'Reference the table',
        'Sync online',
        'Create an invitation',
        'Export your manuscript',
        'Connect to Zenodo',
        'Choose the files to publish',
      ]) {
        await tour.getByRole('button', { name: 'Next' }).click()
        await expect(tour.getByRole('heading')).toHaveText(title)
        const highlighted = page.locator('.example-tour-target')
        await expect(highlighted).toHaveCount(1)
        if (title === 'Find Insert in the writing tools') await expect(highlighted).toHaveAttribute('aria-expanded', 'false')
        if (title === 'Add figures, tables, and equations') {
          const menu = (await highlighted.boundingBox())!
          const trigger = (await page.getByRole('button', {name:'Insert', exact:true}).boundingBox())!
          expect(menu.y).toBeGreaterThanOrEqual(trigger.y + trigger.height - 1)
          expect(menu.x).toBeLessThan(trigger.x + trigger.width)
          expect(menu.x + menu.width).toBeGreaterThan(trigger.x)
        }
        if (title === 'Compare the two versions') await expect(page.getByRole('tab', {name:'Changes'})).toHaveAttribute('aria-selected', 'true')
        if (title === 'Find text in the manuscript') await expect(page.locator('#project-navigation-panel .find-occurrences')).toBeVisible()
        if (title === 'Reference the table') expect(await highlighted.evaluate(el => getComputedStyle(el).position)).toBe('fixed')
        if (title === 'Create an invitation') {
          await highlighted.getByRole('button').click()
          await expect(highlighted.getByRole('status')).toContainText('camille@example.org')
        }
        if (title === 'Choose the files to publish') {
          const manuscript = highlighted.getByRole('checkbox', {name:'paper.qmd'})
          await expect(manuscript).toBeChecked()
          await manuscript.uncheck()
          await highlighted.getByRole('button', {name:'Preview publication'}).click()
          await expect(page.frameLocator('iframe[title="Practice preprint preview"]').getByRole('heading', {name:/DraftMatter: make science/i}).first()).toBeVisible()
          await expect(page.frameLocator('iframe[title="Practice preprint preview"]').getByText('Preprint · Version 1')).toBeVisible()
          await page.getByRole('button', {name:'Close preview'}).click()
          await expect(manuscript).not.toBeChecked()
          await expect(highlighted.getByRole('status').last()).toContainText('Practice complete')
        }
        if (title === 'Make a local project copy') await expect(highlighted.getByRole('link', {name:'Open example in desktop app'})).toHaveAttribute('href', 'draftmatter://open?example=inspectable-paper')
        if (title === 'Inspect the Python source') await expect(highlighted).toHaveAttribute('open', '')
        if (title === 'Find the same table in the paper') await expect(highlighted.locator('.generated-source-note a')).toHaveAttribute('href', 'draftmatter://open?example=inspectable-paper')
      }
      await tour.getByRole('button', { name: 'Finish' }).click()
      await expect(tour).toHaveCount(0)
      await expect(page.getByRole('complementary', { name: 'Interactive example' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Start guided tour' })).toBeVisible()
      await expect(page).toHaveURL(/\/demo$/)
      expect(serviceRequests).toHaveLength(requestCount)
    }
    // React's development StrictMode may repeat the public bootstrap request.
    expect([...new Set(serviceRequests)]).toEqual([`${serviceUrl}/config`])
    expect(errors).toEqual([])
  })

  test(`keeps device setup readable for an unhosted browser at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 })
    await page.goto('/')
    const setup = page.locator('#home-setup')
    const cards = setup.locator('.home-app-setup-grid > article')
    await expect(cards).toHaveCount(3)
    const account = cards.filter({ has: page.getByRole('heading', { name: 'Account & collaboration', exact: true }) })
    const notice = account.locator('.alpha-account-notice')
    await expect(notice).toContainText('Keep independent backups')
    await setup.scrollIntoViewIfNeeded()
    const accountBounds = await account.boundingBox()
    const noticeBounds = await notice.boundingBox()
    expect(noticeBounds!.width).toBeGreaterThan(accountBounds!.width * 0.75)
    for (const card of await cards.all()) {
      const bounds = await card.boundingBox()
      expect(bounds!.height).toBeLessThan(600)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expect(page.getByRole('button', { name: 'Configure collaboration', exact: true })).toBeVisible()
  })
}

for (const width of [1440, 390]) {
  test(`offers ready registration on the hosted landing page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 1440 : 960 })
    const serviceRequests: string[] = []
    await page.addInitScript((service) => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
    await page.route(`${serviceUrl}/**`, (route) => {
      const request = route.request()
      serviceRequests.push(request.url())
      expect(request.headers().authorization).toBeUndefined()
      if (new URL(request.url()).pathname !== '/config') return route.abort()
      return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { oidc: { registrationEnabled: true } } })
    })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Welcome to DraftMatter', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Register', exact: true })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Alpha access' })).toContainText('Choose Sign in, then create an account to join the waiting list.')
    await expect(page.getByRole('region', { name: 'Alpha access' })).toContainText('we’ll email you when you’re invited')
    await expect(page.locator('#home-setup')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.evaluate(async () => { await document.fonts.ready })
    await page.screenshot({ path: test.info().outputPath(`home-registration-ready-${width}.png`), fullPage: true })
    expect([...new Set(serviceRequests)]).toEqual([`${serviceUrl}/config`])
  })
}

test('the hosted learning guide starts the tour inside the public example', async ({ page }) => {
  await page.addInitScript((service) => localStorage.setItem('draftmatter.collaboration.development-service.v1', service), serviceUrl)
  await page.route(serviceUrl + '/config', route => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { oidc: { registrationEnabled: false } } }))
  await page.goto('/learn')
  await page.getByRole('button', { name: 'Start guided tour' }).click()
  await expect(page).toHaveURL(/\/demo\?tour=1$/)
  await expect(page.getByRole('heading', { name: 'Explore this paper' })).toBeVisible()
})

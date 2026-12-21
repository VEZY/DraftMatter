import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('imports uncited references on a phone, reopens the browser draft and exports the library', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    if (localStorage.getItem('draftmatter.structured-source.v1')) return
    localStorage.setItem('draftmatter.structured-source.v1', '# Field notes\n\nNo citations yet.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  const open = async () => {
    await page.locator('.project-switcher').click()
    await page.getByRole('button', { name: 'Bibliography', exact: true }).click()
  }
  await open()
  const file = {
    name: 'from-manager.bib',
    mimeType: 'text/plain',
    buffer: Buffer.from('@book{local1,title={First uncited book},year={2021}}\n@article{local2,title={Second uncited study},year={2024}}'),
  }
  const dialog = page.getByRole('dialog', { name: 'Bibliography', exact: true })
  await dialog.getByLabel('Import bibliography file').setInputFiles(file)
  await dialog.getByRole('button', { name: 'Import references' }).click()
  await expect(dialog).not.toBeVisible()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).toContain('bibliography: references.json')
  await expect(page.locator('.structured-editor-content')).toContainText('No citations yet.')
  await expect(page.locator('.structured-citation')).toHaveCount(0)
  await page.reload()
  await open()
  await dialog.getByLabel('Import bibliography file').setInputFiles(file)
  await expect(dialog).toContainText('2 references already in this project')
  await expect(dialog.getByRole('button', { name: 'Import references' })).toHaveCount(0)
  await dialog.getByLabel('Bibliography format').selectOption('ris')
  await page.evaluate(() => { Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }) })
  await dialog.getByRole('button', { name: 'Export' }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Choose location…' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe('references.ris')
  const ris = await readFile(await download.path(), 'utf8')
  expect(ris).toContain('First uncited book')
  expect(ris).toContain('Second uncited study')
})

test('keeps the previous browser library and manuscript if the import cannot be saved', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('draftmatter.structured-source.v1', '# Field notes\n\nNo citations yet.\n')
    localStorage.setItem('draftmatter.structured-mode.v1', 'true')
  })
  await page.goto('/draft')
  await page.locator('.project-switcher').click()
  await page.getByRole('button', { name: 'Bibliography', exact: true }).click()
  const original = await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'draftmatter.citations.v1') throw new DOMException('Full', 'QuotaExceededError')
      write.call(this, key, value)
    }
    return localStorage.getItem('draftmatter.citations.v1')
  })
  const dialog = page.getByRole('dialog', { name: 'Bibliography', exact: true })
  await dialog.getByLabel('Import bibliography file').setInputFiles({
    name: 'test.bib', mimeType: 'text/plain', buffer: Buffer.from('@book{one,title={Keep me}}'),
  })
  await dialog.getByRole('button', { name: 'Import references' }).click()
  await expect(dialog.getByRole('alert')).toContainText('could not save')
  expect(await page.evaluate(() => localStorage.getItem('draftmatter.citations.v1'))).toBe(original)
  expect(await page.evaluate(() => localStorage.getItem('draftmatter.structured-source.v1'))).not.toContain('bibliography:')
})

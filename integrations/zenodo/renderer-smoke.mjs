import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

// Run as the container's unprivileged user with its real sandbox policy.
const service = spawn(process.execPath, ['integrations/zenodo/renderer-server.mjs'], {
  stdio: 'inherit', env: { ...process.env, DM_RENDER_BIND: '127.0.0.1' },
})
const closed = once(service, 'close')
const endpoint = 'http://127.0.0.1:4175/render'
const doi = '10.5072/zenodo.42'
const paper = {
  doi, version: '2', authors: ['A. Researcher'], reader: (process.env.DM_PAPERS_ORIGIN || 'https://papers.draftmatter.eu') + '/' + doi,
  html: process.argv.includes('--stdin') ? readFileSync(0, 'utf8') :
    '<!doctype html><html lang="en"><head><style>body{color:black}</style></head><body><header><h1>Test manuscript</h1></header><main><p>First line.</p></main></body></html>',
}
const post = input => fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify(input), signal: AbortSignal.timeout(60000) })
try {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await fetch(endpoint).then(r => r.status === 404).catch(() => false)) break
    await wait(100)
  }
  assert.equal((await post({ ...paper, reader: 'https://example.test' })).status, 400)
  const response = await post(paper)
  assert.equal(response.status, 200, 'Renderer must work with the production sandbox enabled.')
  const { pdf, html } = await response.json()
  assert.equal(Buffer.from(pdf, 'base64').subarray(0, 5).toString(), '%PDF-')
  assert.ok(html.includes('Content-Security-Policy') && html.includes(paper.reader))
  console.log('Verified sandboxed PDF and static HTML with DOI backlink.')
} finally {
  service.kill()
  await closed
}

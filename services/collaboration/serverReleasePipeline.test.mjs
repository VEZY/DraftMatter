import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { desktopInstallerNames } from '../../scripts/prepare-desktop-release.mjs'
import {
  assertServerReleaseUnused, createServerManifest, prepareServerAssets, resolveServerReleaseVersion,
  serverDeploymentPaths, serverReleaseIdentity, testedImageRecord,
  verifyDesktopAssets, verifyPublishedServerImage,
} from '../../scripts/prepare-server-release.mjs'

const commit = 'a'.repeat(40)
const identity = serverReleaseIdentity({ version: '0.1.0-alpha.1', commit })
const images = Object.fromEntries(['collaboration', 'web', 'operator', 'zenodo-renderer'].map((kind, index) => [kind, `ghcr.io/vezy/draftmatter-${kind}@sha256:${String(index + 1).repeat(64)}`]))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

describe('immutable server release publication boundary', () => {
  it('keeps the operator SMTP lock identical to the audited root dependency', async () => {
    const rootLock = JSON.parse(await readFile(new URL('../../package-lock.json', import.meta.url), 'utf8'))
    const operatorLock = JSON.parse(await readFile(new URL('../../deploy/single-host/operator-mail/package-lock.json', import.meta.url), 'utf8'))
    const operatorPackage = JSON.parse(await readFile(new URL('../../deploy/single-host/operator-mail/package.json', import.meta.url), 'utf8'))
    expect(operatorPackage.dependencies).toEqual({ nodemailer: rootLock.packages[''].dependencies.nodemailer })
    expect(operatorLock.packages['node_modules/nodemailer']).toEqual(rootLock.packages['node_modules/nodemailer'])
    expect(Object.keys(operatorLock.packages).sort()).toEqual(['', 'node_modules/nodemailer'])
  })

  it('requires a fixed main source and safe version before accepting image identities', () => {
    expect(identity.tag).toBe('server-v0.1.0-alpha.1')
    for (const override of [
      { version: 'latest' }, { version: 'v0.1.0' }, { version: '0.1.0; command' }, { version: '01.1.0' },
      { commit: 'a'.repeat(7) }, { ref: 'refs/heads/other' }, { repository: 'someone/DraftMatter' },
    ]) expect(() => serverReleaseIdentity({ ...identity, ...override })).toThrow()
    const { ['zenodo-renderer']: renderer, ...core } = images
    expect(createServerManifest(identity, images)).toEqual({ schemaVersion: 1, version: identity.version, commit, platform: 'linux/amd64', images: core })
    expect(() => createServerManifest(identity, core)).toThrow('zenodo-renderer')
    expect(() => createServerManifest(identity, { ...core, 'zenodo-renderer': renderer.replace('ghcr.io', 'ghcrXio') })).toThrow('zenodo-renderer')
    expect(() => createServerManifest(identity, { ...images, web: 'ghcr.io/vezy/draftmatter-web:latest' })).toThrow('digest')
    expect(() => createServerManifest(identity, { ...images, operator: images.web })).toThrow('operator')
  })

  it('increments the greatest numeric alpha in the newest server alpha series', () => {
    const earlier = 'b'.repeat(40)
    const tags = [
      `${earlier}\trefs/tags/server-v1.9.0-alpha.99`,
      `${earlier}\trefs/tags/server-v1.10.2-alpha.10`,
      `${earlier}\trefs/tags/server-v1.10.2-alpha.9`,
      `${earlier}\trefs/tags/server-v1.10.0-alpha.88`,
      `${earlier}\trefs/tags/server-v2.0.0-beta.3`,
      `${commit}\trefs/tags/v3.0.0-alpha.70`,
    ].join('\n')
    expect(resolveServerReleaseVersion({ version: '', commit, tags })).toBe('1.10.2-alpha.11')
    expect(resolveServerReleaseVersion({ version: '2.0.0-rc.1', commit, tags })).toBe('2.0.0-rc.1')
  })

  it('requires an explicit version to start the first server alpha series', () => {
    expect(() => resolveServerReleaseVersion({ version: '', commit, tags: '' })).toThrow()
    expect(resolveServerReleaseVersion({ version: '0.1.0-alpha.1', commit, tags: '' })).toBe('0.1.0-alpha.1')
  })

  it('refuses to re-release the source of lightweight or annotated server tags, including stable releases', () => {
    const priorAlpha = `${'c'.repeat(40)}\trefs/tags/server-v0.1.0-alpha.4`
    const stable = 'refs/tags/server-v0.1.0'
    const taggedSources = [
      `${commit}\trefs/tags/server-v0.1.0-alpha.5`,
      `${'b'.repeat(40)}\t${stable}\n${commit}\t${stable}^{}`,
    ]
    for (const taggedSource of taggedSources) {
      const tags = `${priorAlpha}\n${taggedSource}`
      for (const version of ['', '0.2.0-alpha.1']) {
        expect(() => resolveServerReleaseVersion({ version, commit, tags })).toThrow()
      }
    }
  })

  it('accepts only loaded image IDs built for the exact tested source and platform', () => {
    const image = { Id: `sha256:${'b'.repeat(64)}`, Os: 'linux', Architecture: 'amd64', Config: { Labels: { 'org.opencontainers.image.revision': commit, 'org.opencontainers.image.source': 'https://github.com/VEZY/DraftMatter' } } }
    expect(testedImageRecord('web', commit, image)).toEqual({ tag: `draftmatter-web:${commit}`, id: image.Id })
    for (const changed of [
      { ...image, Architecture: 'arm64' }, { ...image, Id: 'sha256:truncated' },
      { ...image, Config: { Labels: { ...image.Config.Labels, 'org.opencontainers.image.revision': 'c'.repeat(40) } } },
    ]) expect(() => testedImageRecord('web', commit, changed)).toThrow('tested')
  })

  it('requires the desktop artifact to match the release version, commit and complete checksum inventory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'draftmatter-desktop-publish-'))
    const installers = desktopInstallerNames(identity.version)
    const [installer] = installers
    const manifest = { version: identity.version, commit, installers }
    const files = { 'desktop-release.json': JSON.stringify(manifest), ...Object.fromEntries(installers.map((name) => [name, `installer ${name}`])) }
    const sums = Object.entries(files).map(([name, content]) => `${digest(content)}  ${name}\n`).join('')
    try {
      for (const [name, content] of Object.entries(files)) await writeFile(join(dir, name), content)
      await writeFile(join(dir, 'SHA256SUMS-desktop'), sums)
      await expect(verifyDesktopAssets(dir, identity)).resolves.toBeUndefined()
      await expect(verifyDesktopAssets(dir, { ...identity, commit: 'b'.repeat(40) })).rejects.toThrow('source revision')
      await expect(verifyDesktopAssets(dir, { ...identity, version: '0.1.0-alpha.2' })).rejects.toThrow()
      await writeFile(join(dir, 'desktop-release.json'), JSON.stringify({ ...manifest, installers: installers.slice(1) }))
      await expect(verifyDesktopAssets(dir, identity)).rejects.toThrow('every expected installer')
      await writeFile(join(dir, 'desktop-release.json'), files['desktop-release.json'])
      await rm(join(dir, installer))
      await expect(verifyDesktopAssets(dir, identity)).rejects.toThrow('every expected installer')
      await writeFile(join(dir, installer), 'changed')
      await expect(verifyDesktopAssets(dir, identity)).rejects.toThrow('Checksum mismatch')
      await writeFile(join(dir, installer), files[installer])
      await writeFile(join(dir, 'unchecked'), 'extra')
      await expect(verifyDesktopAssets(dir, identity)).rejects.toThrow('covered')
      await writeFile(join(dir, 'SHA256SUMS'), 'server checksum collision')
      await expect(verifyDesktopAssets(dir, identity)).rejects.toThrow('distinct')
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it.skipIf(process.platform === 'win32')('leaves a joint release in draft and publishes server-only after a successful upload', async () => {
    const workflow = await readFile(new URL('../../.github/workflows/server-release.yml', import.meta.url), 'utf8')
    const script = workflow.split('name: Attach all release assets and report publication status\n        run: |\n')[1]
      .split('\n      - name:')[0].replace(/^          /gm, '')
    const dir = await mkdtemp(join(tmpdir(), 'draftmatter-publish-step-'))
    const summary = join(dir, 'summary'), calls = join(dir, 'calls')
    const env = { ...process.env, RUNNER_TEMP: dir, GITHUB_STEP_SUMMARY: summary, RELEASE_VERSION: identity.version,
      GITHUB_SHA: commit, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: identity.repository }
    const simulated = [
      'set -eu -o pipefail',
      'git() { printf "server-v0.1.0-alpha.0"; }',
      'gh() {',
      '  printf "%s\\n" "$*" >> "$RUNNER_TEMP/calls"',
      '  if [[ "$1 $2" == "release create" ]]; then',
      '    [[ "$FAIL_UPLOAD" == false ]] || return 1',
      '    printf "https://github.com/VEZY/DraftMatter/releases/tag/untagged-fixture\\n"',
      '  fi',
      '}',
      script,
    ].join('\n')
    try {
      await mkdir(join(dir, 'server-release'))
      await mkdir(join(dir, 'desktop-release'))
      await writeFile(join(dir, 'desktop-release', 'desktop-release.json'), '{}')
      for (const joint of [false, true]) {
        await writeFile(calls, '')
        await writeFile(summary, '')
        execFileSync('bash', ['-c', simulated], { env: { ...env, INCLUDE_DESKTOP: String(joint), FAIL_UPLOAD: 'false' } })
        const log = await readFile(calls, 'utf8'), result = await readFile(summary, 'utf8')
        expect(log).toContain('server-release/SHA256SUMS')
        expect(log.includes('desktop-release/desktop-release.json')).toBe(joint)
        expect(log.includes('git/refs')).toBe(joint)
        expect(log.includes('--draft=false')).toBe(!joint)
        expect(result).toContain(joint ? '/releases/edit/untagged-fixture' : 'Published')
        await writeFile(calls, '')
        await writeFile(summary, '')
        expect(() => execFileSync('bash', ['-c', simulated], { env: { ...env, INCLUDE_DESKTOP: String(joint), FAIL_UPLOAD: 'true' } })).toThrow()
        expect(await readFile(calls, 'utf8')).not.toContain('--draft=false')
        expect(await readFile(summary, 'utf8')).toBe('')
      }
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('refuses private runtime assets and symlinks even when accidentally committed under a deployment directory', () => {
    const publicHelpers = ['scripts/server-backup.sh', 'scripts/server-alpha.sh', 'scripts/stage-alpha-registration.mjs', 'docs/alpha-registration.md', 'deploy/offhost-mac/pull.mjs', 'deploy/offhost-mac/install.mjs', 'docs/offhost-mac-backups.md']
    expect(serverDeploymentPaths(publicHelpers.map((path) => ({ mode: '100644', path })))).toHaveLength(publicHelpers.length)
    expect(serverDeploymentPaths([{ mode: '100644', path: 'deploy/offhost-mac/config.json' }])).toEqual([])
    expect(serverDeploymentPaths([{ mode: '100644', path: 'papers/private-manuscript.md' }, { mode: '100644', path: 'deploy/single-host/compose.yaml' }])).toEqual([{ mode: '100644', path: 'deploy/single-host/compose.yaml' }])
    for (const path of ['deploy/single-host/runtime.env', 'deploy/single-host/tls/ca.key', 'deploy/single-host/secrets/password', 'deploy/single-host/backup.key', 'deploy/single-host/mail.env', 'deploy/single-host/alpha-notifications/receipt']) {
      expect(() => serverDeploymentPaths([{ mode: '100644', path }])).toThrow('Private')
    }
    expect(() => serverDeploymentPaths([{ mode: '120000', path: 'deploy/single-host/compose.yaml' }])).toThrow('symlinks')
  })

  it('verifies a single image and an OCI provenance index against the exact tested configuration ID', async () => {
    const expectedId = `sha256:${'d'.repeat(64)}`
    const image = { schemaVersion: 2, mediaType: 'application/vnd.oci.image.manifest.v1+json', config: { digest: expectedId }, layers: [] }
    const response = (value, override) => {
      const bytes = JSON.stringify(value)
      return new Response(bytes, { headers: { 'docker-content-digest': override ?? `sha256:${digest(bytes)}` } })
    }
    const imageDigest = `sha256:${digest(JSON.stringify(image))}`
    await expect(verifyPublishedServerImage(response(image), { expectedId, readManifest: async () => { throw new Error('Unexpected child fetch') } })).resolves.toBe(imageDigest)
    const descriptor = { digest: imageDigest, platform: { os: 'linux', architecture: 'amd64' } }
    const attestation = { digest: `sha256:${'e'.repeat(64)}`, platform: { os: 'unknown', architecture: 'unknown' }, annotations: { 'vnd.docker.reference.type': 'attestation-manifest' } }
    const index = { schemaVersion: 2, mediaType: 'application/vnd.oci.image.index.v1+json', manifests: [descriptor, attestation] }
    const children = []
    await expect(verifyPublishedServerImage(response(index), { expectedId, readManifest: async (reference) => { children.push(reference); return response(image) } })).resolves.toBe(imageDigest)
    expect(children).toEqual([imageDigest])
    await expect(verifyPublishedServerImage(response({ ...index, mediaType: 'application/vnd.docker.distribution.manifest.list.v2+json' }), { expectedId, readManifest: async () => response(image) })).resolves.toBe(imageDigest)
    for (const manifests of [[attestation], [descriptor, descriptor], [{ ...descriptor, platform: { os: 'linux', architecture: 'arm64' } }]]) {
      await expect(verifyPublishedServerImage(response({ ...index, manifests }), { expectedId, readManifest: async () => response(image) })).rejects.toThrow('exactly one')
    }
    await expect(verifyPublishedServerImage(response(index), { expectedId, readManifest: async () => response({ ...image, config: { digest: 'sha256:wrong' } }) })).rejects.toThrow('digest')
    await expect(verifyPublishedServerImage(response(image, 'sha256:wrong'), { expectedId })).rejects.toThrow('digest')
    await expect(verifyPublishedServerImage(response(image), { expectedId: `sha256:${'f'.repeat(64)}` })).rejects.toThrow('tested image ID')
  })

  it('treats only authenticated registry and GitHub 404 responses as absent releases', async () => {
    const visited = []
    const request = async (url) => {
      visited.push(url)
      return String(url).startsWith('https://ghcr.io/token?') ? Response.json({ token: 'registry-fixture-token' }) : new Response(null, { status: 404 })
    }
    await expect(assertServerReleaseUnused(identity, { token: 'workflow-token', actor: 'fixture', request })).resolves.toBeUndefined()
    expect(visited.filter((url) => String(url).includes('/manifests/'))).toHaveLength(8)
    visited.length = 0
    await expect(assertServerReleaseUnused(identity, { token: 'workflow-token', actor: 'fixture', request, registry: false })).resolves.toBeUndefined()
    expect(visited).toHaveLength(2)
    expect(visited.every(url => String(url).startsWith('https://api.github.com/'))).toBe(true)
    for (const status of [200, 401, 403, 500]) {
      await expect(assertServerReleaseUnused(identity, { token: 'workflow-token', actor: 'fixture', request: async () => new Response('private response must not be copied', { status }) })).rejects.not.toThrow('private response')
    }
    await expect(assertServerReleaseUnused(identity, { token: '', actor: 'fixture', request })).rejects.toThrow('Authenticated')
  })

  it('packages only allowlisted committed public bytes with digests and checksums, preserving previous assets', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'draftmatter-server-package-test-'))
    const repo = join(directory, 'repository'), output = join(directory, 'release')
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Release fixture', GIT_AUTHOR_EMAIL: 'fixture@localhost', GIT_COMMITTER_NAME: 'Release fixture', GIT_COMMITTER_EMAIL: 'fixture@localhost' } }).trim()
    try {
      await mkdir(repo)
      git('init', '--quiet')
      const files = [
        'deploy/single-host/compose.yaml', 'deploy/single-host/prebuilt.yaml',
        'scripts/server-operator.sh', 'scripts/install-server-release.mjs', 'scripts/check-server-release.mjs',
        'papers/private-manuscript.md', 'data/private-data.csv',
      ]
      for (const path of files) { await mkdir(dirname(join(repo, path)), { recursive: true }); await writeFile(join(repo, path), `committed fixture ${path}\n`) }
      await writeFile(join(repo, 'deploy/single-host/prebuilt.yaml'), await readFile(new URL('../../deploy/single-host/prebuilt.yaml', import.meta.url)))
      git('add', '.')
      git('-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '-m', 'Synthetic release source')
      const sourceCommit = git('rev-parse', 'HEAD')
      await writeFile(join(repo, 'scripts/server-operator.sh'), 'UNCOMMITTED_PRIVATE_CANARY\n')
      await writeFile(join(repo, 'deploy/single-host/runtime.env'), 'UNTRACKED_PRIVATE_CANARY\n')
      const releaseIdentity = serverReleaseIdentity({ version: identity.version, commit: sourceCommit })
      const result = await prepareServerAssets({ directory: repo, output, identity: releaseIdentity, images })
      expect(result.files).not.toContain('papers/private-manuscript.md')
      expect(result.files).not.toContain('data/private-data.csv')
      const archive = join(output, result.archiveName)
      const paths = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
      expect(paths).not.toMatch(/runtime\.env|private-manuscript|private-data/)
      expect(execFileSync('tar', ['-xOf', archive, 'draftmatter-server/scripts/server-operator.sh'], { encoding: 'utf8' })).toBe('committed fixture scripts/server-operator.sh\n')
      const manifestBytes = await readFile(join(output, 'server-release.json'))
      expect(JSON.parse(manifestBytes)).toEqual(createServerManifest(releaseIdentity, images))
      const readMember = (name) => execFileSync('tar', ['-xOf', archive, 'draftmatter-server/deploy/single-host/' + name], { encoding: 'utf8' })
      expect(readMember('prebuilt.yaml')).toContain('image: ' + images['zenodo-renderer'])
      expect(readMember('prebuilt.yaml')).not.toContain('DM_ZENODO_RENDERER_IMAGE')
      expect(readMember('zenodo/renderer.env')).toBe(`DM_ZENODO_RENDERER_IMAGE="${images['zenodo-renderer']}"\n`)
      expect(execFileSync('tar', ['-xOf', archive, 'draftmatter-server/server-release.json'])).toEqual(manifestBytes)
      expect(await readFile(join(output, 'SHA256SUMS'), 'utf8')).toBe(`${digest(manifestBytes)}  server-release.json\n${digest(await readFile(archive))}  ${result.archiveName}\n`)
      await expect(prepareServerAssets({ directory: repo, output, identity: releaseIdentity, images })).rejects.toThrow()
      expect(await readFile(join(output, 'server-release.json'))).toEqual(manifestBytes)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

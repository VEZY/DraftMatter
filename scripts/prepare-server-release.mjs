#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { desktopInstallerNames } from './prepare-desktop-release.mjs'

class ServerReleaseError extends Error {}

const coreImageKinds = ['collaboration', 'web', 'operator']
const rendererKind = 'zenodo-renderer'
export const serverImageKinds = [...coreImageKinds, rendererKind]
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const command = (program, args, cwd = process.cwd()) => execFileSync(program, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function validateServerVersion(version) {
  if (typeof version !== 'string' || version.length > 100 || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.\d+)?$/.test(version)) throw new ServerReleaseError('Use a server version such as 0.1.0-alpha.1, without a v prefix.')
  return version
}

export function serverReleaseIdentity({ version, commit, repository = 'VEZY/DraftMatter', ref = 'refs/heads/main' }) {
  validateServerVersion(version)
  if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw new ServerReleaseError('A full lowercase source commit is required.')
  if (repository !== 'VEZY/DraftMatter' || ref !== 'refs/heads/main') throw new ServerReleaseError('Server releases may only be published from VEZY/DraftMatter main.')
  return { version, commit, repository, tag: `server-v${version}`, platform: 'linux/amd64' }
}

export function resolveServerReleaseVersion({ version, commit, tags }) {
  let latestAlpha
  for (const line of tags.split(/\r?\n/)) {
    const [sha, ref] = line.split(/\s+/)
    if (!ref?.startsWith('refs/tags/server-v')) continue
    // ls-remote lists both an annotated tag object and its peeled commit.
    const tag = ref.slice('refs/tags/'.length).replace(/\^\{\}$/, '')
    if (sha === commit) throw new ServerReleaseError(`This commit is already released as ${tag}. Choose a new main commit.`)
    const alpha = /^server-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-alpha\.(\d+)$/.exec(tag)
    if (!alpha) continue
    const parts = alpha.slice(1).map(BigInt)
    if (!latestAlpha) {
      latestAlpha = parts
    } else {
      const different = parts.findIndex((part, index) => part !== latestAlpha[index])
      if (different >= 0 && parts[different] > latestAlpha[different]) latestAlpha = parts
    }
  }
  if (version !== undefined && version !== '') return validateServerVersion(version)
  if (!latestAlpha) throw new ServerReleaseError('No server alpha tag was found. Enter an explicit version to start an alpha series.')
  const [major, minor, patch, counter] = latestAlpha
  return validateServerVersion(`${major}.${minor}.${patch}-alpha.${counter + 1n}`)
}

export function serverImageRepository(kind) {
  if (!serverImageKinds.includes(kind)) throw new ServerReleaseError('Unknown server image kind.')
  return `ghcr.io/vezy/draftmatter-${kind}`
}

export function createServerManifest(identity, images) {
  for (const kind of serverImageKinds) {
    const prefix = serverImageRepository(kind) + '@sha256:'
    const reference = images?.[kind]
    if (typeof reference !== 'string' || !reference.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(reference.slice(prefix.length))) throw new ServerReleaseError(`An immutable ${kind} image digest is required.`)
  }
  // Installed backup and deploy operators compare the three v1 pins byte for byte.
  // The optional renderer's pin travels in the checksummed deployment archive.
  return { schemaVersion: 1, version: identity.version, commit: identity.commit, platform: identity.platform, images: Object.fromEntries(coreImageKinds.map((kind) => [kind, images[kind]])) }
}

export function testedImageRecord(kind, commit, image) {
  const tag = `draftmatter-${kind}:${commit}`
  if (!/^[a-f0-9]{40}$/.test(commit) || image?.Os !== 'linux' || image?.Architecture !== 'amd64' ||
      !/^sha256:[a-f0-9]{64}$/.test(image?.Id ?? '') ||
      image?.Config?.Labels?.['org.opencontainers.image.revision'] !== commit ||
      image?.Config?.Labels?.['org.opencontainers.image.source'] !== 'https://github.com/VEZY/DraftMatter') {
    throw new ServerReleaseError(`The ${kind} image does not match the tested Linux amd64 source revision.`)
  }
  return { tag, id: image.Id }
}

/** Only public, committed deployment sources can enter the server archive. */
export function serverDeploymentPaths(treeEntries) {
  const files = new Set([
    'LICENSE', 'compliance/THIRD_PARTY_NOTICES.md', '.node-version',
    'scripts/init-single-host.mjs', 'scripts/check-single-host.mjs', 'scripts/single-host-config.mjs',
    'scripts/check-production-config.mjs', 'scripts/renew-single-host-tls.mjs',
    'scripts/check-server-release.mjs', 'scripts/install-server-release.mjs', 'scripts/server-operator.sh',
    'scripts/server-backup.sh', 'scripts/server-alpha.sh', 'scripts/stage-alpha-registration.mjs', 'deploy/offhost-mac/pull.mjs', 'deploy/offhost-mac/install.mjs',
    'services/collaboration/config.ts', 'src/legalConfig.ts',
    'docs/alpha-operations.md', 'docs/single-host-backups.md', 'docs/server-releases.md',
    'docs/offhost-mac-backups.md', 'docs/alpha-registration.md',
  ])
  return treeEntries.filter(({ path, mode }) => {
    if (!files.has(path) && !path.startsWith('deploy/single-host/')) return false
    if (mode !== '100644' && mode !== '100755') throw new ServerReleaseError('Server deployment sources must be ordinary committed files, without symlinks.')
    if (path.split('/').some((part) => !part || part === '.' || part === '..' || /[\r\n\0]/.test(part) || /^(?:secrets|tls|runtime\.env|release\.env|mail\.env|alpha-notifications|backup\.key|\.env(?:\..*)?)$/i.test(part)) || /\.(?:pem|key|crt|dmbackup)$/i.test(path)) {
      throw new ServerReleaseError('Private runtime files cannot be included in a server release.')
    }
    return true
  }).sort((left, right) => left.path.localeCompare(right.path))
}

export async function verifyDesktopAssets(directory, identity) {
  const checksumFile = 'SHA256SUMS-desktop'
  const entries = await readdir(directory, { withFileTypes: true })
  if (entries.some((file) => !file.isFile() || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file.name) ||
      ['server-release.json', 'SHA256SUMS', `draftmatter-server-${identity.version}.tar.gz`].includes(file.name))) {
    throw new ServerReleaseError('Desktop assets must be regular files with distinct desktop filenames.')
  }
  const expected = new Set(entries.map((file) => file.name))
  if (!expected.delete(checksumFile) || !expected.has('desktop-release.json')) throw new ServerReleaseError('The desktop release is missing its manifest or checksums.')
  const manifest = JSON.parse(await readFile(join(directory, 'desktop-release.json'), 'utf8'))
  if (manifest.version !== identity.version || manifest.commit !== identity.commit) {
    throw new ServerReleaseError('The desktop artifact belongs to another version or source revision.')
  }
  const required = desktopInstallerNames(identity.version)
  if (!Array.isArray(manifest.installers) || manifest.installers.length !== required.length ||
      !required.every((name) => manifest.installers.includes(name) && expected.has(name))) {
    throw new ServerReleaseError('The desktop release must include every expected installer in its manifest and files.')
  }
  const list = await readFile(join(directory, checksumFile), 'utf8')
  for (const line of list.trimEnd().split(/\r?\n/)) {
    const entry = /^([a-f0-9]{64})  (.+)$/.exec(line)
    if (!entry || !expected.delete(entry[2])) throw new ServerReleaseError('Unexpected or duplicate desktop checksum entry.')
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(join(directory, entry[2]))) hash.update(chunk)
    if (hash.digest('hex') !== entry[1]) throw new ServerReleaseError(`Checksum mismatch for ${entry[2]}.`)
  }
  if (expected.size) throw new ServerReleaseError('Every desktop release asset must be covered by its checksums.')
}

export async function prepareServerAssets({ directory, output, identity, images, includeDesktop = false }) {
  const root = resolve(directory)
  if (command('git', ['rev-parse', `${identity.commit}^{commit}`], root) !== identity.commit) throw new ServerReleaseError('The release commit is not available in this checkout.')
  const entries = command('git', ['ls-tree', '-r', '-z', '--full-tree', identity.commit], root).split('\0').filter(Boolean).map((entry) => {
    const match = /^(\d+) blob [a-f0-9]+\t(.+)$/.exec(entry)
    return match ? { mode: match[1], path: match[2] } : { mode: '', path: entry.slice(entry.indexOf('\t') + 1) }
  })
  const selected = serverDeploymentPaths(entries)
  for (const required of ['deploy/single-host/compose.yaml', 'deploy/single-host/prebuilt.yaml', 'scripts/server-operator.sh', 'scripts/install-server-release.mjs', 'scripts/check-server-release.mjs']) {
    if (!selected.some(({ path }) => path === required)) throw new ServerReleaseError(`Missing committed server deployment source: ${required}`)
  }
  const manifest = createServerManifest(identity, images)
  await mkdir(output, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(tmpdir(), 'draftmatter-server-release-'))
  try {
    const bundle = join(staging, 'draftmatter-server')
    await mkdir(bundle)
    for (const { path, mode } of selected) {
      const target = join(bundle, path)
      await mkdir(dirname(target), { recursive: true })
      let bytes = execFileSync('git', ['show', `${identity.commit}:${path}`], { cwd: root, maxBuffer: 8 * 1024 * 1024 })
      if (path === 'deploy/single-host/prebuilt.yaml') {
        const source = bytes.toString('utf8')
        const placeholder = '${DM_ZENODO_RENDERER_IMAGE:-draftmatter-zenodo-renderer:unconfigured}'
        if (source.split(placeholder).length !== 2) throw new ServerReleaseError('Expected exactly one renderer image in the prebuilt Compose template.')
        bytes = Buffer.from(source.replace(placeholder, images[rendererKind]))
      }
      await writeFile(target, bytes, { mode: mode === '100755' ? 0o755 : 0o644, flag: 'wx' })
    }
    const rendererEnv = join(bundle, 'deploy/single-host/zenodo/renderer.env')
    await mkdir(dirname(rendererEnv), { recursive: true })
    await writeFile(rendererEnv, `DM_ZENODO_RENDERER_IMAGE="${images[rendererKind]}"\n`, { flag: 'wx' })
    const manifestBytes = JSON.stringify(manifest, null, 2) + '\n'
    await writeFile(join(bundle, 'server-release.json'), manifestBytes, { flag: 'wx' })
    const archiveName = `draftmatter-server-${identity.version}.tar.gz`
    const archivePath = join(output, archiveName)
    // Exclusive creation prevents a local retry from replacing previous assets.
    await writeFile(archivePath, '', { flag: 'wx' })
    command('tar', ['-czf', archivePath, '-C', staging, 'draftmatter-server'])
    await writeFile(join(output, 'server-release.json'), manifestBytes, { flag: 'wx' })
    const checksums = `${sha256(Buffer.from(manifestBytes))}  server-release.json\n${sha256(await readFile(archivePath))}  ${archiveName}\n`
    await writeFile(join(output, 'SHA256SUMS'), checksums, { flag: 'wx' })
    const desktopNotes = includeDesktop
      ? `## Desktop\n\nChoose the installer for your operating system and processor. Verify it against SHA256SUMS-desktop. The macOS builds use ad hoc signatures and Windows installers are unsigned. [Installation instructions](https://github.com/${identity.repository}/blob/${identity.commit}/docs/installation.md).\n\n`
      : ''
    const notes = `Source: https://github.com/${identity.repository}/commit/${identity.commit}\n\n${desktopNotes}## Server (Linux amd64)\n\nDownload the deployment archive, server-release.json and SHA256SUMS, verify the checksums, then follow docs/server-releases.md in the archive. The images in server-release.json are immutable digests promoted from the exact tested images. The optional Zenodo PDF renderer digest is pinned in the archived prebuilt.yaml and deploy/single-host/zenodo/renderer.env. Configure the four GHCR packages as public before using anonymous docker pull.\n`
    await writeFile(join(output, 'server-release-notes.md'), notes, { flag: 'wx' })
    return { manifest, archiveName, files: selected.map(({ path }) => path) }
  } finally { await rm(staging, { recursive: true, force: true }) }
}

async function registryToken(repository, token, actor, request) {
  const query = new URLSearchParams({ service: 'ghcr.io', scope: `repository:${repository}:pull,push` })
  const response = await request(`https://ghcr.io/token?${query}`, { signal: AbortSignal.timeout(30_000), headers: { Authorization: `Basic ${Buffer.from(`${actor}:${token}`).toString('base64')}` } })
  if (!response.ok) throw new ServerReleaseError(`Cannot authenticate to GHCR (HTTP ${response.status}); no tags were changed.`)
  const body = await response.json()
  if (typeof body.token !== 'string' || !body.token) throw new ServerReleaseError('GHCR did not return a registry token.')
  return body.token
}

async function registryManifest(repository, tag, token, actor, request) {
  const bearer = await registryToken(repository, token, actor, request)
  return request(`https://ghcr.io/v2/${repository}/manifests/${tag}`, { signal: AbortSignal.timeout(30_000), headers: {
    Authorization: `Bearer ${bearer}`,
    Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json',
  } })
}

/** Verify the platform child rather than mistaking a provenance index for an image. */
export async function verifyPublishedServerImage(response, { expectedId, readManifest }) {
  const read = async (value, expectedDigest) => {
    if (!value.ok || Number(value.headers.get('content-length') ?? 0) > 4 * 1024 * 1024) throw new ServerReleaseError('The published registry manifest could not be read within its safety limit.')
    const bytes = Buffer.from(await value.arrayBuffer())
    const digest = `sha256:${sha256(bytes)}`
    if (bytes.length > 4 * 1024 * 1024 || value.headers.get('docker-content-digest') !== digest || (expectedDigest && expectedDigest !== digest)) throw new ServerReleaseError('The registry manifest digest does not match its bytes.')
    let document
    try { document = JSON.parse(bytes.toString('utf8')) } catch { throw new ServerReleaseError('The registry returned an unreadable manifest.') }
    if (document.schemaVersion !== 2) throw new ServerReleaseError('An OCI or Docker schema 2 image manifest is required.')
    return { digest, document }
  }
  let image = await read(response)
  if (Array.isArray(image.document.manifests)) {
    const platformImages = image.document.manifests.filter((entry) => entry.platform?.os === 'linux' && entry.platform?.architecture === 'amd64' &&
      (!entry.platform.variant || entry.platform.variant === 'v1') && entry.annotations?.['vnd.docker.reference.type'] !== 'attestation-manifest')
    if (platformImages.length !== 1 || !/^sha256:[a-f0-9]{64}$/.test(platformImages[0].digest ?? '')) throw new ServerReleaseError('The registry index must identify exactly one Linux amd64 image.')
    const child = platformImages[0].digest
    image = await read(await readManifest(child), child)
  }
  if (Array.isArray(image.document.manifests) || image.document.config?.digest !== expectedId) throw new ServerReleaseError('The registry image configuration differs from the exact tested image ID.')
  return image.digest
}

/** Fail closed on authentication/network errors; only a genuine 404 is absent. */
export async function assertServerReleaseUnused(identity, { token, actor, request = fetch, registry = true }) {
  if (!token || !actor) throw new ServerReleaseError('Authenticated release preflight is required.')
  for (const path of [`releases/tags/${identity.tag}`, `git/ref/tags/${identity.tag}`]) {
    const response = await request(`https://api.github.com/repos/${identity.repository}/${path}`, { signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } })
    if (response.status !== 404) throw new ServerReleaseError(response.ok ? `The release/tag ${identity.tag} already exists; choose a new version.` : `Cannot verify release availability (HTTP ${response.status}); publication refused.`)
  }
  if (!registry) return
  for (const kind of serverImageKinds) {
    const repository = serverImageRepository(kind).slice('ghcr.io/'.length)
    for (const tag of [`sha-${identity.commit}`, identity.version]) {
      const response = await registryManifest(repository, tag, token, actor, request)
      if (response.status !== 404) throw new ServerReleaseError(response.ok ? `The ${kind} image tag already exists; server images are never overwritten.` : `Cannot verify the ${kind} image tag (HTTP ${response.status}); publication refused.`)
    }
  }
}

async function main() {
  const [mode, fileOrDirectory, output] = process.argv.slice(2)
  const commit = process.env.RELEASE_COMMIT
  let version = process.env.RELEASE_VERSION
  if (mode === 'preflight') {
    let tags
    try {
      tags = command('git', ['ls-remote', '--tags', 'origin', 'refs/tags/server-v*'])
    } catch {
      throw new ServerReleaseError('Cannot read server release tags from origin. Check repository access before retrying.')
    }
    version = resolveServerReleaseVersion({ version, commit, tags })
  }
  const identity = serverReleaseIdentity({ version, commit, repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF })
  if (command('git', ['rev-parse', 'HEAD']) !== identity.commit) throw new ServerReleaseError('The checked-out source does not match the workflow commit.')
  const inspect = (tag) => JSON.parse(command('docker', ['image', 'inspect', tag]))[0]
  if (mode === 'preflight') {
    // A read-only job must not request push scope for a package that may not
    // exist yet. Registry collision checks run under packages:write below.
    await assertServerReleaseUnused(identity, { token: process.env.GH_TOKEN, actor: process.env.GITHUB_ACTOR, registry: false })
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `version=${identity.version}\n`)
    console.log(`Server release preflight passed: ${identity.tag}, ${identity.commit}.`)
  } else if (mode === 'verify-desktop-assets') {
    await verifyDesktopAssets(fileOrDirectory, identity)
    console.log(`Verified the desktop assets for ${identity.version} from ${identity.commit}.`)
  } else if (mode === 'export-tested-images') {
    await mkdir(fileOrDirectory, { recursive: true })
    const images = Object.fromEntries(serverImageKinds.map((kind) => [kind, testedImageRecord(kind, identity.commit, inspect(`draftmatter-${kind}:${identity.commit}`))]))
    await writeFile(join(fileOrDirectory, 'tested-images.json'), JSON.stringify({ schemaVersion: 1, commit: identity.commit, platform: identity.platform, images }, null, 2) + '\n', { flag: 'wx' })
  } else if (mode === 'verify-tested-images' || mode === 'publish-images') {
    const tested = JSON.parse(await readFile(fileOrDirectory, 'utf8'))
    if (tested.schemaVersion !== 1 || tested.commit !== identity.commit || tested.platform !== identity.platform) throw new ServerReleaseError('The tested image artifact belongs to another source revision or platform.')
    for (const kind of serverImageKinds) {
      const actual = testedImageRecord(kind, identity.commit, inspect(`draftmatter-${kind}:${identity.commit}`))
      if (tested.images?.[kind]?.id !== actual.id || tested.images?.[kind]?.tag !== actual.tag) throw new ServerReleaseError('A loaded image differs from the verified artifact.')
    }
    if (mode === 'verify-tested-images') { console.log('All four loaded images match the exact tested source and image IDs.'); return }
    await assertServerReleaseUnused(identity, { token: process.env.GH_TOKEN, actor: process.env.GITHUB_ACTOR })
    const images = {}
    for (const kind of serverImageKinds) {
      const repository = serverImageRepository(kind)
      for (const tag of [`sha-${identity.commit}`, identity.version]) {
        command('docker', ['tag', tested.images[kind].tag, `${repository}:${tag}`])
        command('docker', ['push', `${repository}:${tag}`])
      }
      const response = await registryManifest(repository.slice('ghcr.io/'.length), `sha-${identity.commit}`, process.env.GH_TOKEN, process.env.GITHUB_ACTOR, fetch)
      const digest = await verifyPublishedServerImage(response, {
        expectedId: tested.images[kind].id,
        readManifest: (reference) => registryManifest(repository.slice('ghcr.io/'.length), reference, process.env.GH_TOKEN, process.env.GITHUB_ACTOR, fetch),
      })
      images[kind] = `${repository}@${digest}`
    }
    await prepareServerAssets({ directory: process.cwd(), output, identity, images, includeDesktop: process.env.INCLUDE_DESKTOP === 'true' })
    console.log(`Prepared server release assets for ${identity.tag}; no runtime secrets or research data were included.`)
  } else throw new ServerReleaseError('Use preflight, verify-desktop-assets <directory>, export-tested-images <directory>, verify-tested-images <metadata>, or publish-images <metadata> <output-directory>.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error instanceof ServerReleaseError ? error.message : 'Server release preparation failed. Publication must stop; inspect the failing phase without exposing registry credentials.'); process.exitCode = 1 })
}

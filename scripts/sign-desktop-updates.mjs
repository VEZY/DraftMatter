import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { checkVersion, installers } from './prepare-desktop-release.mjs'

const [directory, output] = process.argv.slice(2)
const version = checkVersion(process.env.RELEASE_VERSION)
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const decodePacket = (encoded) => Buffer.from(Buffer.from(encoded, 'base64').toString('utf8').split(/\r?\n/)[1], 'base64')
const packet = decodePacket(config.plugins.updater.pubkey)
const key = createPublicKey({
  format: 'der', type: 'spki',
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), packet.subarray(10)]),
})
const platforms = {}
for (const [target, formats] of Object.entries(installers)) {
  const arch = target.split('-')[0]
  const os = target.includes('darwin') ? 'darwin' : target.includes('windows') ? 'windows' : 'linux'
  const packages = os === 'darwin'
    ? { app: `darwin_${arch === 'x86_64' ? 'x64' : arch}_app.app.tar.gz` }
    : formats
  for (const [format, suffix] of Object.entries(packages)) {
    if (format === 'deb') continue
    const name = `DraftMatter_${version}_${suffix}`
    const file = join(directory, name)
    execFileSync('node_modules/.bin/tauri', ['signer', 'sign', file], { stdio: ['ignore', 'ignore', 'inherit'] })
    const signature = readFileSync(file + '.sig', 'utf8').trim()
    const sig = decodePacket(signature)
    const bytes = readFileSync(file)
    const message = sig.toString('ascii', 0, 2) === 'ED' ? createHash('blake2b512').update(bytes).digest() : bytes
    if (!sig.subarray(2, 10).equals(packet.subarray(2, 10)) || !verify(null, message, key, sig.subarray(10))) {
      throw new Error('Update signature does not match the public key embedded in DraftMatter.')
    }
    unlinkSync(file + '.sig')
    platforms[`${os}-${arch}-${format}`] = {
      url: `https://github.com/VEZY/DraftMatter/releases/download/server-v${version}/${name}`, signature,
    }
  }
}
writeFileSync(output, JSON.stringify({ version, platforms }, null, 2))

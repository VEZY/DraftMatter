import { spawnSync } from 'node:child_process'
import { publicDesktopRelease } from '../website/githubReleases.ts'

const args = process.argv.slice(2)
const config = []
// Release builds already stage their own version and bundle configuration.
if (!process.env.DESKTOP_RELEASE_VERSION && !process.env.GITHUB_ACTIONS) {
  const release = await publicDesktopRelease(AbortSignal.timeout(30000))
  if (!release) throw new Error('No published DraftMatter desktop release found.')
  console.log(`Building local DraftMatter ${release.version}`)
  config.push('--config', JSON.stringify({ version: release.version }))
}
const result = spawnSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'build', ...args, ...config], { stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1

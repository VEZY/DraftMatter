import { loadProjectBibliographies } from './bibliography'
import { isSyncProjectFilePath } from './collaboration/projectFiles'
import { referencedBibliographyPaths } from './collaborationProjectSnapshot'
import { desktopHost, type ProjectFileInventory, type ProjectSyncScope } from './desktopHost'
import { defaultTrackedSyncPaths, MAX_SELECTIVE_SYNC_FILE_BYTES } from './selectiveSync'
import { publicationAssetPaths } from './publicationAssets'
import { MAX_SHARED_IMAGE_BYTES, sharedImage, type ProjectResources } from './sharedEditor/projectResources'

export function syncReferences(source: string, manuscriptPath: string) {
  // Unknown paths stay optional. A malformed reference must never broaden the selection.
  let figurePaths: string[] = []
  let bibliographyPaths: string[] = []
  try { figurePaths = publicationAssetPaths(source) } catch { /* Leave these for manual selection. */ }
  try { bibliographyPaths = referencedBibliographyPaths(source, manuscriptPath) } catch { /* As above. */ }
  return { figurePaths, bibliographyPaths }
}

export function initialSyncFiles(inventory: ProjectFileInventory, source: string, manuscriptPath: string) {
  if (!isSyncProjectFilePath(manuscriptPath)) throw new Error('Choose a manuscript inside the project folder before syncing.')
  const files = inventory.files.filter(file => isSyncProjectFilePath(file.path) && file.path !== manuscriptPath)
  const { figurePaths, bibliographyPaths } = syncReferences(source, manuscriptPath)
  const defaults = new Set(defaultTrackedSyncPaths({ files, manuscriptPath, figurePaths, bibliographyPaths }))
  const rows = files.map(({ path, bytes }) => {
    const tooLarge = bytes > MAX_SELECTIVE_SYNC_FILE_BYTES
    const suggested = defaults.has(path) && !tooLarge
    const hint = tooLarge ? 'Over the 32 MiB transfer limit' : !suggested ? 'Optional' : bibliographyPaths.includes(path) ? 'Bibliography' : 'Used in manuscript'
    return { path, bytes, suggested, hint, disabled: tooLarge }
  }).sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.path.localeCompare(b.path))
  return [{ path: manuscriptPath, bytes: new TextEncoder().encode(source).length, suggested: true, hint: 'Manuscript, review history and retained results', disabled: true }, ...rows]
}

export async function persistSyncSelection(root: string, scope: ProjectSyncScope, trackedPaths: string[], excludedPaths: string[]) {
  const { state, revision } = await desktopHost.readProjectSyncState(root, scope)
  await desktopHost.saveProjectSyncState({
    root, scope, expectedRevision: revision,
    state: { ...state, trackedPaths: [...trackedPaths].sort(), excludedPaths: [...excludedPaths].sort() },
  })
}

/** Live previews are a second publication channel. Read only the agreed local files, never the global citation cache. */
export async function selectedSyncResources(root: string, scope: ProjectSyncScope, source: string, manuscriptPath: string): Promise<ProjectResources> {
  const { state } = await desktopHost.readProjectSyncState(root, scope)
  const { figurePaths, bibliographyPaths } = syncReferences(source, manuscriptPath)
  const selected = (path: string) => state.trackedPaths.includes(path) && !state.excludedPaths.includes(path)
  const paths = figurePaths.filter(path => selected(path) && /\.(?:png|jpe?g|gif|webp|svg)$/i.test(path))
  const assets = paths.length ? await desktopHost.readProjectAssets(root, paths) : []
  const bibliography = await loadProjectBibliographies(bibliographyPaths.filter(selected), async path => (await desktopHost.readBibliography(root, path)).content)
  return {
    images: assets.filter(asset => paths.includes(asset.path) && asset.bytes.length <= MAX_SHARED_IMAGE_BYTES)
      .map(asset => sharedImage(asset.path, Uint8Array.from(asset.bytes))),
    citations: bibliography.records,
  }
}

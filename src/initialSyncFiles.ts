import { loadProjectBibliographies } from './bibliography'
import { DEFAULT_ACQUISITION_BIBLIOGRAPHY } from './bibliographyPath'
import { isVisibleSyncPath } from './collaboration/projectFiles'
import { referencedBibliographyPaths } from './collaborationProjectSnapshot'
import { desktopHost, type ProjectFileInventory, type ProjectSyncScope } from './desktopHost'
import { defaultTrackedSyncPaths, isSelectableSyncPath, MAX_SELECTIVE_SYNC_FILE_BYTES } from './selectiveSync'
import { publicationAssetPaths } from './publicationAssets'
import { projectFigureType } from './projectFigureTypes'
import { MAX_SHARED_IMAGE_BYTES, sharedImage, type ProjectResources } from './sharedEditor/projectResources'

export function syncReferences(source: string, manuscriptPath: string) {
  // Unknown paths stay optional. A malformed reference must never broaden the selection.
  let figurePaths: string[] = []
  let bibliographyPaths: string[] = []
  try { figurePaths = publicationAssetPaths(source) } catch { /* Leave these for manual selection. */ }
  try { bibliographyPaths = referencedBibliographyPaths(source, manuscriptPath) } catch { /* As above. */ }
  return { figurePaths: figurePaths.filter(isVisibleSyncPath), bibliographyPaths: bibliographyPaths.filter(isVisibleSyncPath) }
}

export function initialSyncFiles(inventory: ProjectFileInventory, source: string, manuscriptPath: string) {
  if (!isVisibleSyncPath(manuscriptPath)) throw new Error('Choose a visible manuscript inside the project folder before syncing.')
  const { figurePaths, bibliographyPaths } = syncReferences(source, manuscriptPath)
  const files = inventory.files.filter(({ path }) => isSelectableSyncPath(path) && path !== manuscriptPath
    && (path === DEFAULT_ACQUISITION_BIBLIOGRAPHY || !bibliographyPaths.includes(path)))
  const defaults = new Set(defaultTrackedSyncPaths({ files, manuscriptPath, figurePaths, bibliographyPaths }))
  const rows = files.map(({ path, bytes }) => {
    const tooLarge = bytes > MAX_SELECTIVE_SYNC_FILE_BYTES
    const suggested = defaults.has(path) && !tooLarge
    const hint = tooLarge ? 'Over the 1 GB project storage limit' : !suggested ? 'Optional' : bibliographyPaths.includes(path) ? 'Bibliography' : 'Used in manuscript'
    return { path, bytes, suggested, hint, disabled: tooLarge }
  }).sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.path.localeCompare(b.path))
  return [{ path: manuscriptPath, bytes: new TextEncoder().encode(source).length, suggested: true, hint: 'Manuscript', disabled: true }, ...rows]
}

export async function persistSyncSelection(root: string, scope: ProjectSyncScope, trackedPaths: string[], excludedPaths: string[]) {
  const { state, revision } = await desktopHost.readProjectSyncState(root, scope)
  await desktopHost.saveProjectSyncState({
    root, scope, expectedRevision: revision,
    state: { ...state, trackedPaths: trackedPaths.filter(isSelectableSyncPath).sort(), excludedPaths: excludedPaths.filter(isVisibleSyncPath).sort() },
  })
}

/** Apply the explicit sharing choice made at migration. Keep the saved baselines and both copies of each original. */
export async function retireBibliographySyncPaths(root: string, scope: ProjectSyncScope, legacyPaths: readonly string[], syncReferences: boolean) {
  const { state, revision } = await desktopHost.readProjectSyncState(root, scope)
  const canonical = DEFAULT_ACQUISITION_BIBLIOGRAPHY
  const retired = new Set(legacyPaths.filter(path => isVisibleSyncPath(path) && path !== canonical))
  const tracked = new Set(state.trackedPaths.filter(path => isSelectableSyncPath(path) && !retired.has(path)))
  const excluded = new Set([...state.excludedPaths, ...retired])
  if (syncReferences) { tracked.add(canonical); excluded.delete(canonical) }
  else { tracked.delete(canonical); excluded.add(canonical) }
  return desktopHost.saveProjectSyncState({
    root, scope, expectedRevision: revision,
    state: { ...state, trackedPaths: [...tracked].sort(), excludedPaths: [...excluded].sort() },
  })
}

/** Live previews are a second publication channel. Read only the agreed local files, never the global citation cache. */
export async function selectedSyncResources(root: string, scope: ProjectSyncScope, source: string, manuscriptPath: string): Promise<ProjectResources> {
  const { state } = await desktopHost.readProjectSyncState(root, scope)
  const { figurePaths, bibliographyPaths: referenced } = syncReferences(source, manuscriptPath)
  const bibliographyPaths = referenced.filter(path => path === DEFAULT_ACQUISITION_BIBLIOGRAPHY)
  const selected = (path: string) => state.trackedPaths.includes(path) && !state.excludedPaths.includes(path)
  // A large file can be followed without being loaded into the live editor.
  const references = [...figurePaths, ...bibliographyPaths].filter(selected)
  const inventory = references.length ? await desktopHost.listProjectFiles(root) : undefined
  const sizes = new Map(inventory?.files.map(file => [file.path, file.bytes]))
  const paths = figurePaths.filter(path => selected(path) && (sizes.get(path) ?? 0) <= MAX_SHARED_IMAGE_BYTES && projectFigureType(path))
  const assets = paths.length ? await desktopHost.readProjectAssets(root, paths) : []
  const bibliography = await loadProjectBibliographies(bibliographyPaths.filter(path => selected(path) && (sizes.get(path) ?? 0) <= 10 * 1024 * 1024), async path => (await desktopHost.readBibliography(root, path)).content)
  return {
    images: assets.filter(asset => paths.includes(asset.path) && asset.bytes.length <= MAX_SHARED_IMAGE_BYTES)
      .map(asset => sharedImage(asset.path, Uint8Array.from(asset.bytes))),
    citations: bibliography.records,
  }
}

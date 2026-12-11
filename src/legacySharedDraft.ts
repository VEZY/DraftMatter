// Earlier browser builds saved the active shared manuscript in the local draft slot.
// Use project ownership evidence so an unrelated offline draft survives the migration.
export function removeLegacySharedDraft(storage: Storage, projects: Array<{id: string; name: string}>) {
  const metaKey = 'draftmatter.project-meta.v1'
  const journals = Object.keys(storage).filter(key => key.startsWith('draftmatter.recovery.v3:'))
  const sharedPaths = new Set<string>()
  for (const key of journals) {
    try {
      const identity = JSON.parse(decodeURIComponent(key.slice(key.indexOf(':') + 1)))
      if (identity.kind !== 'collaboration') continue
      sharedPaths.add(identity.documentPath)
      storage.removeItem(key)
    } catch { /* An unknown journal belongs to its original owner. */ }
  }
  let meta
  try { meta = JSON.parse(storage.getItem(metaKey) ?? 'null') } catch { return }
  if (!meta || !(sharedPaths.has(meta.filename) || projects.some(project =>
    meta.filename === project.id + '.qmd' && meta.projectName === project.name))) return
  for (const key of [metaKey, 'draftmatter.structured-source.v1', 'draftmatter.structured-mode.v1',
    'draftmatter.draft.v2', 'draftmatter.citations.v1']) storage.removeItem(key)
}

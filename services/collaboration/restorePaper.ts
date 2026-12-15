import { createHash, randomUUID } from 'node:crypto'
import * as Y from 'yjs'
import { readPaperZip } from '../../src/paperArchive'
import { parseCslJson } from '../../src/bibliography'
import { CollaborativeDocument } from '../../src/sharedEditor/collaboration'
import { publishProjectResources, sharedImage } from '../../src/sharedEditor/projectResources'
import { PROJECT_FILE_CHUNK_BYTES } from '../../src/collaboration/projectFiles'
import { WorkspaceAccessError } from '../../src/collaboration/workspaceService'
import type { PostgresWorkspaceService } from './postgresWorkspaceService'
import type { PostgresProjectFileService } from './projectFiles'
import type { PostgresCollaborationStore } from './postgresStore'
import { publishedPaper } from './paperLifecycle'

export function restorePaper(
  accounts: PostgresWorkspaceService,
  files: PostgresProjectFileService,
  store: PostgresCollaborationStore,
) {
  return async (token: string, request: { doi: string; digest: string; name: string }) => {
    await accounts.getCurrentIdentity(token, 'write')
    const name = request.name?.trim()
    if (!name || name.length > 200)
      throw new WorkspaceAccessError('invalid-request', 'Choose a name up to 200 characters.')
    const paper = await publishedPaper(request.doi)
    if (request.digest !== paper.digest)
      throw new WorkspaceAccessError('invalid-request', 'The archive has changed. Check the DOI again.')
    const { source, files: entries } = readPaperZip(paper.bytes)
    const doc = new CollaborativeDocument()
    try {
      doc.reconcilePortableSource(source, 'collaboration-bootstrap')
      const bib = entries.find((entry) => entry.path === 'references.json')
      publishProjectResources(doc.doc, {
        citations: bib ? parseCslJson(new TextDecoder().decode(bib.content)).records : [],
        images: entries
          .filter((entry) => /\.(svg|png|jpe?g|gif|webp)$/i.test(entry.path) && entry.size <= 2097152)
          .map((entry) => sharedImage(entry.path, entry.content)),
      })
      // Never revive an old room, its local bindings, or its collaborators.
      const workspace = await accounts.createWorkspace(token, { id: 'import-' + randomUUID(), name })
      const project = await accounts.createProject(token, workspace.id, { id: 'paper-' + randomUUID(), name })
      const scope = { workspaceId: workspace.id, projectId: project.id }
      await store.appendUpdate(scope, Y.encodeStateAsUpdate(doc.doc))
      for (const { path, size, content } of entries) {
        const upload = await files.begin(token, scope, {
          path,
          size,
          mediaType: 'application/octet-stream',
          expectedVersionId: null,
        })
        try {
          for (let i = 0; i < size; i += PROJECT_FILE_CHUNK_BYTES) {
            const part = content.subarray(i, i + PROJECT_FILE_CHUNK_BYTES)
            await files.putPart(
              token,
              scope,
              upload.id,
              1 + i / PROJECT_FILE_CHUNK_BYTES,
              part,
              createHash('sha256').update(part).digest('hex'),
            )
          }
          await files.complete(token, scope, upload.id)
        } catch (error) {
          await files.cancel(token, scope, upload.id).catch(() => {})
          throw error
        }
      }
      return scope
    } finally {
      doc.destroy()
    }
  }
}

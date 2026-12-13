import { desktopHost, type ProjectSyncFileSnapshot } from './desktopHost'
import { PROJECT_FILE_CHUNK_BYTES, PROJECT_FILE_QUOTA_BYTES, isSyncProjectFilePath } from './collaboration/projectFiles'
import { projectFilePartHash, type ProjectFileSource } from './collaboration/projectFileClient'

/** One verified, immutable snapshot. The part size matches the server's resumable upload protocol. */
export function projectSyncFileSource(root: string, snapshot: ProjectSyncFileSnapshot, host: Pick<typeof desktopHost, 'readProjectSyncPart'> = desktopHost): ProjectFileSource {
  const { path, bytes: size, modifiedMs, partHashes } = snapshot
  const chunk = PROJECT_FILE_CHUNK_BYTES
  if (!isSyncProjectFilePath(path) || !snapshot.exists || snapshot.tooLarge || !snapshot.hash || modifiedMs === null ||
      !Number.isSafeInteger(size) || size < 0 || size > PROJECT_FILE_QUOTA_BYTES || partHashes?.length !== Math.ceil(size / chunk)) {
    throw new Error(`The file snapshot for ${path} is unavailable or incomplete. Refresh before transferring it.`)
  }
  return {
    size,
    slice(start, end) {
      const index = start / chunk
      if (!Number.isSafeInteger(index) || start < 0 || start >= size || end !== Math.min(size, start + chunk)) throw new Error('Read one complete project file part at a time.')
      return {
        async arrayBuffer() {
          const sha256 = partHashes[index]
          const bytes = await host.readProjectSyncPart(root, path, size, modifiedMs, index + 1, sha256)
          if (bytes.length !== end - start || await projectFilePartHash(bytes) !== sha256) throw new Error(`${path} changed while it was being transferred. Refresh and retry.`)
          return bytes.slice().buffer
        },
      }
    },
  }
}

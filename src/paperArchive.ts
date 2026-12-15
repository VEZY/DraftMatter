import { crc32, storedZipLayout } from './zipArchive'
import { isSyncProjectFilePath } from './collaboration/projectFiles'

export interface ArchiveEntry {
  workspaceId: string
  id: string
  name: string
  doi: string | null
  digest: string | null
}
export function zenodoId(input: string) {
  const match = input.trim().match(/^(?:https:\/\/doi\.org\/)?10\.(5072|5281)\/zenodo\.(\d{1,18})\/?$/i)
  if (!match) throw Error('Enter a Zenodo DOI or https://doi.org link.')
  return {
    origin: match[1] === '5072' ? 'https://sandbox.zenodo.org' : 'https://zenodo.org',
    id: match[2],
    doi: '10.' + match[1] + '/zenodo.' + match[2],
  }
}

// DraftMatter writes stored ZIPs. Check both directories against our writer,
// including offsets, attributes and checksums, before using any entry.
export function readPaperZip(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const entries = []
  const names = new Set<string>()
  let offset = 0
  const invalid = () => Error('Expected an intact DraftMatter project.zip with safe, unique paths.')
  while (offset + 30 <= bytes.length && data.getUint32(offset, true) === 0x04034b50) {
    const size = data.getUint32(offset + 18, true)
    const start = offset + 30 + data.getUint16(offset + 26, true)
    const path = decoder.decode(bytes.subarray(offset + 30, start))
    const key = path.normalize('NFC').toLowerCase()
    if (start + size > bytes.length || !isSyncProjectFilePath(path) || names.has(key) || entries.length >= 10000)
      throw invalid()
    names.add(key)
    const content = bytes.subarray(start, start + size)
    entries.push({ path, size, crc: crc32(content), content })
    offset = start + size
  }
  const layout = storedZipLayout(entries)
  let position = 0
  function match(block: Uint8Array) {
    if (!block.every((value, i) => value === bytes[position + i])) throw invalid()
    position += block.length
  }
  entries.forEach((entry, index) => {
    match(layout.headers[index])
    position += entry.size
  })
  for (const block of layout.directory) match(block)
  if (position !== bytes.length) throw invalid()
  const candidates = entries.filter(
    (entry) => /\.(qmd|md)$/i.test(entry.path) && !/(^|\/)readme\.md$/i.test(entry.path),
  )
  const quarto = candidates.filter((entry) => /\.qmd$/i.test(entry.path))
  const main =
    candidates.find((entry) => /^paper\.(qmd|md)$/i.test(entry.path)) ??
    (quarto.length === 1 ? quarto[0] : candidates.length === 1 ? candidates[0] : undefined)
  if (!main) throw Error('Cannot identify the main manuscript in this archive.')
  const source = decoder.decode(main.content)
  if (!source.trim()) throw invalid()
  return { source, main, files: entries.filter((entry) => entry !== main) }
}

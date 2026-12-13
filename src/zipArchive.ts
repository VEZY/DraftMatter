export interface StoredZipFile {
  name: string
  bytes: Uint8Array | string
}

const encoder = new TextEncoder()

// Each uncompressed entry has a local and central header, both with its UTF-8 name.
// The end record adds another 22 bytes, independent of the number of entries.
export function storedZipByteLength(files: readonly { path: string; size: number }[]) {
  return files.reduce((bytes, file) => bytes + file.size + 30 + 46 + 2 * encoder.encode(file.path).byteLength, 22)
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

/** Pass the previous result when a file spans several reads. */
export function crc32(bytes: Uint8Array, previous = 0) {
  let crc = previous ^ 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255]
  return (crc ^ 0xffffffff) >>> 0
}

function write16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true)
}

function write32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true)
}

function safeArchiveName(name: string) {
  if (!name || name.length > 1024 || name.includes('\\') || name.startsWith('/') || name.includes('\0')) {
    throw new Error(`Invalid ZIP entry name: ${JSON.stringify(name)}.`)
  }
  const segments = name.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error(`ZIP entry names must be portable relative paths: ${JSON.stringify(name)}.`)
  }
  return name
}

// Build the same headers for streamed and in-memory exports. Stable ZIP bytes
// keep a retry on the original publication even if the transfer method changes.
export function storedZipLayout(files: readonly { path: string; size: number; crc: number }[]) {
  if (files.length > 65_535) throw new Error('A ZIP archive cannot contain more than 65,535 files.')
  const headers: Uint8Array[] = []
  const directory: Uint8Array[] = []
  const seen = new Set<string>()
  let offset = 0
  let centralSize = 0
  for (const { path, size, crc } of files) {
    const filename = safeArchiveName(path)
    if (seen.has(filename)) throw new Error(`Duplicate ZIP entry: ${filename}.`)
    seen.add(filename)
    const name = encoder.encode(filename)
    if (!Number.isSafeInteger(size) || size < 0 || size > 0xffffffff) throw new Error('Invalid ZIP entry size.')
    const header = new Uint8Array(30 + name.length)
    const view = new DataView(header.buffer)
    write32(view, 0, 0x04034b50)
    write16(view, 4, 20)
    write16(view, 6, 0x0800)
    write32(view, 14, crc)
    write32(view, 18, size)
    write32(view, 22, size)
    write16(view, 26, name.length)
    header.set(name, 30)
    headers.push(header)

    const central = new Uint8Array(46 + name.length)
    const record = new DataView(central.buffer)
    write32(record, 0, 0x02014b50)
    write16(record, 4, 20)
    central.set(header.subarray(4, 30), 6)
    write32(record, 42, offset)
    central.set(name, 46)
    directory.push(central)
    centralSize += central.length
    offset += header.length + size
  }
  if (offset + centralSize + 22 > 0xffffffff) throw new Error('Archive too large for ZIP32.')
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  write32(endView, 0, 0x06054b50)
  write16(endView, 8, files.length)
  write16(endView, 10, files.length)
  write32(endView, 12, centralSize)
  write32(endView, 16, offset)
  directory.push(end)
  return { headers, directory, size: offset + centralSize + end.length }
}

/** Build a deterministic, uncompressed ZIP archive without platform or timestamp metadata. */
export function createStoredZip(files: StoredZipFile[]): Uint8Array<ArrayBuffer> {
  const contents = files.map(file => typeof file.bytes === 'string' ? encoder.encode(file.bytes) : file.bytes)
  const { headers, directory, size } = storedZipLayout(files.map(({ name }, i) => ({
    path: name, size: contents[i].length, crc: crc32(contents[i]),
  })))
  const archive = new Uint8Array(size)
  let cursor = 0
  function append(part: Uint8Array) {
    archive.set(part, cursor)
    cursor += part.length
  }
  contents.forEach((bytes, i) => { append(headers[i]); append(bytes) })
  directory.forEach(append)
  return archive
}

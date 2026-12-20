const figureTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf',
}

export function projectFigureType(path: string) {
  const extension = path.match(/\.([a-z]+)$/i)?.[1].toLowerCase()
  return extension && Object.hasOwn(figureTypes, extension) ? figureTypes[extension] : undefined
}

export function hasPdfHeader(bytes: Uint8Array) {
  return new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')
}

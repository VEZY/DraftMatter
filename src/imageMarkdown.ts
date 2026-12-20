/** The standalone image syntax shared by authoring and publication exports. */
export const standaloneImagePattern = /^\s*!\[((?:\\.|[^\[\]\\\r\n]|\[(?:\\.|[^\[\]\\\r\n])*\])*)\]\((<(?:(?:\\.)|[^>\\\r\n])*>|(?:\\.|[^\\)\s])+)(?:\s+(?:"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)'))?\)(?:\s*\{((?:\\.|[^}\\\r\n])+)\})?\s*$/

export function unescapeImageText(value: string) {
  return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1')
}

export function parseMarkdownImage(line: string) {
  const image = line.match(standaloneImagePattern)
  if (!image) return undefined
  // Pandoc gives the bracketed Markdown to the caption. Store an explicit
  // description separately so edits never append a second alt attribute.
  let explicitAlt: string | undefined
  const attributes = image[5]?.replace(/(?:^|\s+)([\w:.-]+)=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s"']+))/g,
    (token, key, double, single, bare) => {
      if (key !== 'alt') return token
      explicitAlt = unescapeImageText(double ?? single ?? bare)
      return ''
    }).trim()
  return {
    captionMarkdown: image[1],
    explicitAlt,
    alt: explicitAlt ?? unescapeImageText(image[1].replace(/\\.|(\*{1,3}|_{1,2})((?:\\.|[^*_\\])+?)\1/g, (token, _mark, text) => text ?? token)),
    source: unescapeImageText(image[2].startsWith('<') ? image[2].slice(1, -1) : image[2]),
    title: image[3] !== undefined || image[4] !== undefined ? unescapeImageText(image[3] ?? image[4]) : null,
    attributes: attributes || null,
  }
}

import { citationLabelRuns } from './citation'
import { numberPublicationLines } from './publicationPrintLines'
import { validateCleanProjection } from './document'
import { formatCrossReferenceTarget } from './crossReference'
import { parseDisplayEquation } from './displayEquation'
import { resolveFootnotes, type ResolvedFootnoteDocument } from './footnotes'
import { buildPublicationByline, normalizePublicationOrcid, parsePublicationMetadata, removeDuplicateLeadingTitle, type PublicationMetadata } from './publicationMetadata'
import { isPipeTableSeparator, parseTableCaptionLine, pipeTableAlignments, pipeTableCells } from './tableSyntax'
import { projectComputationsForPublication } from './publicationComputation'
import { isExplicitlyUnnumbered, numberedManuscriptObjects } from './numberedObjects'
import { parseStructuredManuscript } from './structuredManuscript'
import { isSafePortableLinkDestination } from './portableLink'
import { publicationBytesDataUrl, resolvePublicationImage, validatePublicationAssets, type PublicationAssetOptions } from './publicationAssets'
import { publicationMathml } from './publicationMath'
import { parseMarkdownImage } from './imageMarkdown'

export interface NativeHtmlExportOptions extends PublicationAssetOptions {
  lineNumbers?: boolean
  title?: string
  language?: string
  citationLabels?: Record<string, string>
  bibliography?: Array<{ id: string; value: string }>
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function safeId(value: string) {
  const id = value.trim().toLowerCase().replace(/[^a-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '')
  return id || 'section'
}

function safeAssetUrl(value: string) {
  const trimmed = value.trim()
  if (!trimmed || /^(?:javascript|vbscript|file):/i.test(trimmed)) return ''
  if (/^data:/i.test(trimmed) && !/^data:image\/(?:png|gif|jpeg|webp|svg\+xml);base64,/i.test(trimmed)) return ''
  return escapeHtml(trimmed)
}

function renderPublicationByline(metadata: PublicationMetadata) {
  const byline = buildPublicationByline(metadata.authorDetails, metadata.authors)
  if (!byline.authors.length) return { html: '', meta: '' }
  const rich = byline.authors.some((author) => Boolean(author.orcid || author.affiliationNumbers.length))
  const meta = byline.authors.map((author) => {
    let validOrcid: string | undefined
    try { validOrcid = normalizePublicationOrcid(author.orcid ?? '') } catch { validOrcid = undefined }
    const orcid = validOrcid
      ? `\n<meta name="citation_author_orcid" content="https://orcid.org/${escapeHtml(validOrcid)}">`
      : ''
    return `<meta name="citation_author" content="${escapeHtml(author.name)}">${orcid}`
  }).join('\n')
  if (!rich) return {
    html: `<p class="authors">${byline.authors.map((author) => escapeHtml(author.name)).join(' · ')}</p>`,
    meta,
  }
  const authors = byline.authors.map((author) => {
    const affiliationReferences = author.affiliationNumbers.length
      ? `<sup class="affiliation-references" aria-label="Affiliations ${author.affiliationNumbers.join(', ')}">${author.affiliationNumbers.map((number) => `<a href="#affiliation-${number}">${number}</a>`).join(',')}</sup>`
      : ''
    let validOrcid: string | undefined
    try { validOrcid = normalizePublicationOrcid(author.orcid ?? '') } catch { validOrcid = undefined }
    const orcid = author.orcid
      ? validOrcid
        ? `<a class="orcid" href="https://orcid.org/${escapeHtml(validOrcid)}" rel="noopener noreferrer">ORCID ${escapeHtml(validOrcid)}</a>`
        : `<span class="orcid">ORCID ${escapeHtml(author.orcid)}</span>`
      : ''
    return `<span class="author"><span class="author-name">${escapeHtml(author.name)}</span>${affiliationReferences}${orcid ? ` ${orcid}` : ''}</span>`
  }).join(' · ')
  const affiliations = byline.affiliations.length
    ? `<ol class="affiliations">${byline.affiliations.map((affiliation, index) => `<li id="affiliation-${index + 1}">${escapeHtml(affiliation)}</li>`).join('')}</ol>`
    : ''
  return { html: `<div class="byline"><p class="authors">${authors}</p>${affiliations}</div>`, meta }
}

interface FootnoteRenderContext {
  numbers: Record<string, number>
  occurrences: Record<string, number>
  objectLabels: Record<string, string>
}

function renderInline(value: string, options: NativeHtmlExportOptions, footnotes?: FootnoteRenderContext) {
  const token = /(\\[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]| {2,}\n|\\\n|\[[^\]\r\n]+\]\([^)\r\n]+\)|\[[^\]\r\n]*@[a-zA-Z0-9_:.+-]+[^\]\r\n]*\](?:\{\.narrative-citation\})?|`[^`\r\n]*`|\*\*[^*\r\n]+\*\*|\*[^*\r\n]+\*|\[\^[a-zA-Z0-9_.:-]+\]|\$[^$\r\n]+\$|@(?:fig|tbl|eq|sec)-[a-zA-Z0-9](?:[a-zA-Z0-9_.:-]*[a-zA-Z0-9])?)/g
  let html = ''
  let cursor = 0
  for (const match of value.matchAll(token)) {
    const start = match.index ?? 0
    html += escapeHtml(value.slice(cursor, start))
    const raw = match[0]
    const link = raw.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
    if (/^(?: {2,}|\\)\n$/.test(raw)) {
      html += '<br>'
    } else if (raw.startsWith('\\')) {
      html += escapeHtml(raw.slice(1))
    } else if (link) {
      const destination = link[2].match(/^(\S+?)(?:\s+["']([^"']*)["'])?$/)
      const url = destination?.[1] ?? ''
      const safe = isSafePortableLinkDestination(url) ? safeAssetUrl(url) : ''
      html += safe ? `<a href="${safe}"${destination?.[2] ? ` title="${escapeHtml(destination[2])}"` : ''}>${renderInline(link[1], options, footnotes)}</a>` : renderInline(link[1], options, footnotes)
    } else if (raw.startsWith('**')) {
      html += `<strong>${renderInline(raw.slice(2, -2), options, footnotes)}</strong>`
    } else if (raw.startsWith('*')) {
      html += `<em>${renderInline(raw.slice(1, -1), options, footnotes)}</em>`
    } else if (raw.startsWith('`')) {
      html += `<code>${escapeHtml(raw.slice(1, -1))}</code>`
    } else if (raw.startsWith('[^')) {
      const label = raw.slice(2, -1)
      const number = footnotes?.numbers[label]
      if (number) {
        const occurrence = (footnotes.occurrences[label] ?? 0) + 1
        footnotes.occurrences[label] = occurrence
        const suffix = occurrence === 1 ? '' : `-${occurrence}`
        html += `<sup id="fnref-${safeId(label)}${suffix}"><a class="footnote-reference" href="#fn-${safeId(label)}" role="doc-noteref" aria-label="Footnote ${number}">${number}</a></sup>`
      } else {
        html += escapeHtml(raw)
      }
    } else if (raw.startsWith('$')) {
      const equation = raw.slice(1, -1)
      html += `<span class="equation inline-equation" data-tex="${escapeHtml(equation)}" role="math">${publicationMathml(equation)}</span>`
    } else if (raw.startsWith('@') || /^\[@(?:fig|tbl|eq|sec)-[\w.:-]+\]$/.test(raw)) {
      const id = raw.startsWith('@') ? raw.slice(1) : raw.slice(2, -1)
      html += `<a class="cross-reference" href="#${escapeHtml(id)}">${escapeHtml(footnotes?.objectLabels[id] ?? formatCrossReferenceTarget(id))}</a>`
    } else {
      const citekeys = [...raw.matchAll(/@([a-zA-Z0-9_:.+-]+)/g)].map((item) => item[1])
      const label = options.citationLabels?.[raw] ?? `(${citekeys.join('; ')})`
      html += `<cite class="citation" data-citekeys="${escapeHtml(citekeys.join(' '))}">${citationLabelRuns(label).map(({ tag, text }) => tag ? `<${tag}>${escapeHtml(text)}</${tag}>` : escapeHtml(text)).join('')}</cite>`
    }
    cursor = start + raw.length
  }
  html += escapeHtml(value.slice(cursor))
  return html
}

function startsBlock(lines: string[], index: number) {
  const line = lines[index] ?? ''
  return /^\s*(?:#{1,6}\s+|```|~~~|>\s?|[-+*]\s+|\d+[.)]\s+|\$\$)/.test(line)
    || Boolean(parseMarkdownImage(line))
    || (line.includes('|') && isPipeTableSeparator(lines[index + 1] ?? ''))
}

function renderBody(source: string, options: NativeHtmlExportOptions, footnotes: FootnoteRenderContext) {
  const lines = source.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
  const html: string[] = []
  let index = 0
  let sourceLine = 1
  const append = (markup: string) => html.push(options.lineNumbers
    ? `<div class="publication-source-line" data-line="${sourceLine}">${markup}</div>`
    : markup)
  let insideRetainedOutput = false
  const counters = { figure: 0, table: 0, equation: 0 }
  while (index < lines.length) {
    sourceLine = index + 1
    const line = lines[index]
    const outputMarker = line.match(/^<!--\s*dm-output:(start|end)\b/)
    if (outputMarker) {
      insideRetainedOutput = outputMarker[1] === 'start'
      index += 1
      continue
    }
    if (!line.trim()) {
      index += 1
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      const level = heading[1].length
      const attributes = heading[2].match(/^(.*?)\s+\{([^}]+)\}$/)
      const attributed = attributes && /(?:^|\s)(?:#[a-zA-Z]|\.[a-zA-Z]|[a-zA-Z][\w-]*=)/.test(attributes[2]) ? attributes : null
      const label = attributed?.[1] ?? heading[2]
      const id = attributed?.[2].match(/(?:^|\s)#([a-zA-Z][\w.:-]*)/)?.[1] ?? safeId(label)
      append(`<h${level} id="${escapeHtml(id)}">${renderInline(label, options, footnotes)}</h${level}>`)
      index += 1
      continue
    }
    const fence = line.match(/^\s*(`{3,}|~{3,})([^\s{]*)\s*(.*)$/)
    if (fence) {
      const marker = fence[1][0]
      const length = fence[1].length
      const code: string[] = []
      index += 1
      while (index < lines.length && !new RegExp(`^\\s*${marker}{${length},}\\s*$`).test(lines[index])) {
        code.push(lines[index])
        index += 1
      }
      if (index < lines.length) index += 1
      const language = safeId(fence[2] || 'text')
      append(insideRetainedOutput
        ? `<pre class="execution-output"><samp>${escapeHtml(code.join('\n'))}</samp></pre>`
        : `<pre class="source-code"><code class="language-${escapeHtml(language)}">${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }
    const equation = parseDisplayEquation(lines, index)
    if (equation) {
      const unnumbered = isExplicitlyUnnumbered(equation.sourceAttributes)
      const number = unnumbered ? undefined : ++counters.equation
      const caption = equation.closed ? parseTableCaptionLine(lines[equation.end] ?? '') : null
      if (equation.closed) {
        const id = equation.label ? ` id="${escapeHtml(equation.label)}"` : ''
        const numberMarkup = number ? `<span class="equation-number" aria-label="Equation ${number}">(${number})</span>` : ''
        const captionMarkup = caption ? `<figcaption>${number ? `<strong>Equation ${number}.</strong> ` : ''}${renderInline(caption.captionMarkdown, options, footnotes)}</figcaption>` : ''
        append(`<figure class="equation-figure"><div${id} class="equation display-equation" data-tex="${escapeHtml(equation.tex)}" role="math">${publicationMathml(equation.tex, true)}${numberMarkup}</div>${captionMarkup}</figure>`)
      } else {
        append(`<pre class="raw-source" aria-label="Unclosed display equation">${escapeHtml(lines.slice(index, equation.end).join('\n'))}</pre>`)
      }
      index = equation.end + (caption ? 1 : 0)
      continue
    }
    const figure = parseMarkdownImage(line)
    if (figure) {
      const attributes = figure.attributes?.trim()
      const label = attributes?.match(/(?:^|\s)#([a-zA-Z][\w.:-]*)/)?.[1]
      const unnumbered = isExplicitlyUnnumbered(attributes)
      const number = unnumbered ? undefined : ++counters.figure
      const caption = parseTableCaptionLine(lines[index + 1] ?? '')
      const source = figure.source
      const asset = resolvePublicationImage(source, options)
      const url = safeAssetUrl(asset ? publicationBytesDataUrl(asset.bytes) : source)
      const id = label ? ` id="${escapeHtml(label)}"` : ''
      const title = figure.title ? ` title="${escapeHtml(figure.title)}"` : ''
      const captionText = caption?.captionMarkdown
      const captionMarkup = number || captionText
        ? `<figcaption>${number ? `<strong>Figure ${number}.</strong>` : ''}${captionText ? `${number ? ' ' : ''}${renderInline(captionText, options, footnotes)}` : ''}</figcaption>`
        : ''
      append(url
        ? `<figure${id}><img src="${url}" alt="${escapeHtml(figure.alt)}"${title}>${captionMarkup}</figure>`
        : `<figure${id} class="missing-asset">${captionMarkup || `<figcaption>${escapeHtml(figure.alt)}</figcaption>`}<p>Unsafe or missing asset path</p></figure>`)
      index += caption ? 2 : 1
      continue
    }
    if (line.includes('|') && isPipeTableSeparator(lines[index + 1] ?? '')) {
      const headers = pipeTableCells(line)
      const alignments = pipeTableAlignments(lines[index + 1])
      index += 2
      const rows: string[][] = []
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        rows.push(pipeTableCells(lines[index]))
        index += 1
      }
      const caption = parseTableCaptionLine(lines[index] ?? '')
      if (caption) index += 1
      const unnumbered = isExplicitlyUnnumbered(caption?.sourceAttributes)
      const number = unnumbered ? undefined : ++counters.table
      const id = caption?.label ? ` id="${escapeHtml(caption.label)}"` : ''
      const alignment = (cellIndex: number) => alignments[cellIndex] ? ` style="text-align:${alignments[cellIndex]}"` : ''
      const captionMarkup = number || caption
        ? `<caption>${number ? `<strong>Table ${number}.</strong>` : ''}${caption ? `${number ? ' ' : ''}${renderInline(caption.captionMarkdown, options, footnotes)}` : ''}</caption>`
        : ''
      append(`<div class="table-wrap"><table${id}>${captionMarkup}<thead><tr>${headers.map((cell, cellIndex) => `<th${alignment(cellIndex)}>${renderInline(cell, options, footnotes)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${headers.map((_header, cellIndex) => `<td${alignment(cellIndex)}>${renderInline(row[cellIndex] ?? '', options, footnotes)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line)
      const items: string[] = []
      while (index < lines.length && (ordered ? /^\s*\d+[.)]\s+/.test(lines[index]) : /^\s*[-+*]\s+/.test(lines[index]))) {
        items.push(lines[index].replace(/^\s*(?:[-+*]|\d+[.)])\s+/, ''))
        index += 1
      }
      const tag = ordered ? 'ol' : 'ul'
      append(`<${tag}>${items.map((item) => `<li>${renderInline(item, options, footnotes)}</li>`).join('')}</${tag}>`)
      continue
    }
    if (/^\s*>/.test(line)) {
      const quote: string[] = []
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ''))
        index += 1
      }
      append(`<blockquote>${renderInline(quote.join(' '), options, footnotes)}</blockquote>`)
      continue
    }
    if (/^\s*(?:<[^>]+>|:{3,}\s*\{)/.test(line)) {
      const raw: string[] = [line]
      index += 1
      while (index < lines.length && lines[index].trim() && !startsBlock(lines, index)) {
        raw.push(lines[index])
        index += 1
      }
      append(`<pre class="raw-source" aria-label="Escaped raw source">${escapeHtml(raw.join('\n'))}</pre>`)
      continue
    }
    const paragraph = [line]
    index += 1
    while (index < lines.length && lines[index].trim() && !startsBlock(lines, index)) {
      paragraph.push(lines[index])
      index += 1
    }
    append(`<p>${renderInline(paragraph.join('\n'), options, footnotes)}</p>`)
  }
  return html.join('\n')
}

function renderFootnotes(resolved: ResolvedFootnoteDocument, options: NativeHtmlExportOptions, context: FootnoteRenderContext) {
  if (!resolved.footnotes.length) return ''
  const items = resolved.footnotes.map((footnote) => {
    const missing = footnote.missing ? ' class="missing-footnote"' : ''
    const hasReference = (context.occurrences[footnote.label] ?? 0) > 0
    const backlink = hasReference ? ` <a class="footnote-backref" href="#fnref-${safeId(footnote.label)}" aria-label="Back to footnote ${footnote.number}">↩</a>` : ''
    return `<li id="fn-${safeId(footnote.label)}"${missing}>${renderInline(footnote.content, options, context)}${backlink}</li>`
  }).join('')
  return `<section class="footnotes" role="doc-endnotes" aria-label="Footnotes"><hr><ol>${items}</ol></section>`
}

export function renderNativeHtmlExport(source: string, options: NativeHtmlExportOptions = {}) {
  validatePublicationAssets(options.assets)
  const diagnostics = validateCleanProjection(source)
  if (diagnostics.some((diagnostic) => diagnostic.code === 'clean-anchor-leak' || diagnostic.code === 'clean-review-leak')) {
    throw new Error('Native HTML export accepts only a clean DraftMatter projection without review storage markers.')
  }
  const publicationSource = projectComputationsForPublication(source)
  const metadata = parsePublicationMetadata(publicationSource)
  const title = options.title ?? metadata.title ?? 'DraftMatter manuscript'
  const authors = renderPublicationByline(metadata)
  const bibliography = options.bibliography?.length
    ? `<section class="bibliography" aria-labelledby="references"><h2 id="references">References</h2>${options.bibliography.map((entry) => `<p id="ref-${safeId(entry.id)}">${escapeHtml(entry.value)}</p>`).join('')}</section>`
    : ''
  const cleanBody = removeDuplicateLeadingTitle(metadata.body, title)
  const resolvedFootnotes = resolveFootnotes(cleanBody)
  const objectLabels = Object.fromEntries(numberedManuscriptObjects(parseStructuredManuscript(resolvedFootnotes.body).document)
    .filter((object) => object.label && object.number)
    .map((object) => [object.label!, `${object.kind === 'figure' ? 'Figure' : object.kind === 'table' ? 'Table' : 'Equation'} ${object.number}`]))
  const footnoteContext: FootnoteRenderContext = { numbers: resolvedFootnotes.numbers, occurrences: {}, objectLabels }
  const renderedBody = renderBody(resolvedFootnotes.body, options, footnoteContext)
  const footnotes = renderFootnotes(resolvedFootnotes, options, footnoteContext)
  return `<!doctype html>
<html lang="${escapeHtml(options.language ?? metadata.language ?? 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${authors.meta}
<style>
:root{color-scheme:light;--ink:#26312c;--muted:#69756f;--line:#dfe4e0;--paper:#fff;--wash:#f5f7f5;--accent:#466b59}*{box-sizing:border-box}html{background:var(--wash);font-family:Georgia,"Times New Roman",serif;color:var(--ink);line-height:1.65}body{background:var(--paper);box-shadow:0 10px 40px rgba(31,44,37,.08);margin:40px auto;max-width:840px;padding:72px 84px}h1,h2,h3,h4,h5,h6{font-family:Inter,system-ui,sans-serif;line-height:1.25;margin:1.8em 0 .65em}h1{font-size:2.35rem;margin-top:0}h2{border-bottom:1px solid var(--line);font-size:1.35rem;padding-bottom:.35em}p{margin:.75em 0}.authors{color:var(--muted);font-family:Inter,system-ui,sans-serif;margin-top:-1.4rem}.author{white-space:nowrap}.affiliation-references{font-size:.7em;margin-left:.08em;vertical-align:super}.affiliation-references a{text-decoration:none}.orcid{font-size:.72em;white-space:nowrap}.affiliations{color:var(--muted);font-family:Inter,system-ui,sans-serif;font-size:.76rem;line-height:1.4;margin:-.35rem 0 1.4rem;padding-left:1.35rem}.affiliations li{padding-left:.15rem}.byline{break-inside:avoid}a{color:var(--accent)}cite{font-style:normal;color:#385e4c}.equation{font-family:"STIX Two Math",Cambria,serif}.equation-figure{margin:1.4rem 0}.display-equation{margin:0;overflow:auto;position:relative;text-align:center}.equation-number{font-family:Inter,system-ui,sans-serif;font-size:.82rem;position:absolute;right:0}figure{margin:1.6rem 0}figure img{display:block;height:auto;max-width:100%}figcaption{color:var(--muted);font-family:Inter,system-ui,sans-serif;font-size:.82rem;margin-top:.45rem}.source-code,.execution-output{background:#f7f8f7;border:0;border-radius:3px;margin:1rem 0;overflow:auto;padding:.65rem .8rem;white-space:pre-wrap}.source-code code,.execution-output samp,.raw-source{font-family:"SFMono-Regular",Consolas,monospace;font-size:.78rem}.execution-output samp{color:var(--ink)}.raw-source{background:#fff8f3;border-left:3px solid #c98b65;overflow:auto;padding:.75rem}.table-wrap{overflow-x:auto}table{border-collapse:collapse;margin:1.25rem 0;width:100%}caption{caption-side:top;color:var(--muted);font-family:Inter,system-ui,sans-serif;font-size:.82rem;padding-bottom:.45rem;text-align:left}th,td{border-bottom:1px solid var(--line);padding:.5rem;text-align:left}th{font-family:Inter,system-ui,sans-serif;font-size:.82rem}blockquote{border-left:3px solid #afbeb6;color:#53615a;margin:1.2rem 0;padding:.2rem 1rem}.footnote-reference{font-size:.75em;text-decoration:none;vertical-align:super}.footnotes{color:#46534c;font-size:.85rem;margin-top:2rem}.footnotes hr{border:0;border-top:1px solid var(--line);margin:0 0 1rem;width:28%}.footnotes li{padding-left:.25rem}.footnote-backref{text-decoration:none}.missing-footnote{color:#8b4f36}.bibliography p{font-size:.9rem;padding-left:1.5rem;text-indent:-1.5rem}@media print{html{background:#fff}body{box-shadow:none;margin:0;max-width:none;padding:0}@page{margin:18mm 16mm}a{color:inherit;text-decoration:none}h1{font-size:2.1rem}h1,h2,h3{break-after:avoid}h2{margin-top:1.2em}.display-equation,figure,table{margin-top:1rem;margin-bottom:1rem}.source-code,.execution-output,figure,table,.footnotes li,.bibliography p{break-inside:avoid}.bibliography h2{margin-top:1em}}@media screen and (max-width:700px){body{box-shadow:none;margin:0;padding:36px 24px}}
.publication-source-line{position:relative;display:flow-root;padding-inline-start:2.8rem}
.publication-source-line::before{content:attr(data-line);position:absolute;inset-inline-start:0;top:.8rem;color:var(--muted);font:11px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
@media print{
  @page{size:A4}
  main p{margin-block:.28em;text-align:justify;text-align-last:start;-webkit-hyphens:auto;hyphens:auto}
  main p :is(code,math){-webkit-hyphens:none;hyphens:none}
  main :is(h1,h2,h3,h4,h5,h6){margin-block:.7em .22em}
  .publication-source-line:has(> :is(h1,h2,h3,h4,h5,h6)) + .publication-source-line > :is(h2,h3,h4,h5,h6){margin-block-start:.25em}
  main:has(> .publication-source-line){width:178mm}
  .publication-source-line::before{content:none}
  .print-line-start{position:relative}
  .print-line-start::before{content:attr(data-print-line);position:absolute;right:calc(100% + var(--line-inset) - 1.8rem);top:50%;transform:translateY(-50%);color:var(--muted);font:10px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap}
  .publication-source-line:has(> :is(h1,h2,h3)){break-after:avoid}}
</style>
</head>
<body>
<header><h1>${escapeHtml(title)}</h1>${authors.html}</header>
<main>${renderedBody}</main>
${footnotes}
${bibliography}
</body>
</html>
`
}

export async function printNativeHtml(
  html: string,
  requestPrint: () => void | Promise<void> = () => window.print(),
) {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const publicationBody = parsed.body.innerHTML
  const publicationStyles = parsed.querySelector('style')?.textContent
  if (!publicationBody || !publicationStyles) throw new Error('The publication print view could not be prepared.')

  document.querySelectorAll('[data-draftmatter-print-root], [data-draftmatter-print-style]').forEach((node) => node.remove())
  const previousTitle = document.title
  const printRoot = document.createElement('section')
  printRoot.lang = parsed.documentElement.lang
  printRoot.dataset.draftmatterPrintRoot = 'true'
  printRoot.style.display = 'none'
  printRoot.innerHTML = publicationBody
  // The editor and the print view can contain the same object IDs.
  const printIds = new Map([...printRoot.querySelectorAll('[id]')].map(element => [element.id, `dm-print-${element.id}`]))
  for (const element of printRoot.querySelectorAll('[id]')) element.id = printIds.get(element.id)!
  for (const anchor of printRoot.querySelectorAll('a[href^="#"]')) {
    const target = printIds.get(anchor.getAttribute('href')!.slice(1))
    if (target) anchor.setAttribute('href', `#${target}`)
  }
  for (const element of printRoot.querySelectorAll('[aria-labelledby]')) {
    const ids = element.getAttribute('aria-labelledby')!.split(/\s+/)
    element.setAttribute('aria-labelledby', ids.map(id => printIds.get(id) ?? id).join(' '))
  }

  const printStyle = document.createElement('style')
  printStyle.dataset.draftmatterPrintStyle = 'true'
  printStyle.media = 'print'
  printStyle.textContent = `${publicationStyles}\nhtml:root,body{height:auto;min-width:0;overflow:visible}body > *:not([data-draftmatter-print-root]){display:none!important}[data-draftmatter-print-root]{display:block!important}`
  document.head.append(printStyle)
  document.body.append(printRoot)
  document.title = parsed.title || previousTitle

  // Keep the editor's viewport, toolbar and typography rules out of the PDF.
  const editorSheets = [...document.styleSheets].filter(sheet => sheet.ownerNode !== printStyle && !sheet.disabled)
  const beforePrint = () => {
    for (const sheet of editorSheets) sheet.disabled = true
    // Measure the actual print root when the browser has activated print
    // media. Some native dialogs fire beforeprint earlier and use the copy
    // already measured below.
    if (printRoot.getBoundingClientRect().width) numberPublicationLines(document, printRoot)
  }
  window.addEventListener('beforeprint', beforePrint)
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    window.removeEventListener('beforeprint', beforePrint)
    for (const sheet of editorSheets) sheet.disabled = false
    printRoot.remove()
    printStyle.remove()
    document.title = previousTitle
    window.removeEventListener('afterprint', cleanup)
  }
  window.addEventListener('afterprint', cleanup, { once: true })
  try {
    await Promise.all([...printRoot.querySelectorAll('img')].map(async (image) => {
      if (typeof image.decode === 'function') await image.decode()
      else if (!image.complete) await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('A publication figure could not be loaded for printing.'))
      })
      if (!image.naturalWidth) throw new Error('A publication figure could not be loaded for printing.')
    }))
    if (document.fonts?.ready) await document.fonts.ready
    if (printRoot.querySelector('.publication-source-line')) {
      // The native print dialog may measure before print media becomes active.
      // Lay out a script-free copy at the same A4 text width first.
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', 'allow-same-origin')
      frame.setAttribute('aria-hidden', 'true')
      frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:178mm;height:1px;border:0;visibility:hidden'
      document.body.append(frame)
      try {
        const copy = frame.contentDocument!
        const styles = copy.createElement('style')
        styles.textContent = publicationStyles.replaceAll('@media print', '@media all')
          .replaceAll('@media screen and', '@media print and')
        copy.documentElement.lang = printRoot.lang
        copy.head.append(styles)
        copy.body.innerHTML = printRoot.innerHTML
        await copy.fonts.ready
        numberPublicationLines(copy)
        // Move the measured nodes intact. Serializing and reparsing can change
        // shaping at text-node boundaries, particularly at automatic hyphens.
        printRoot.replaceChildren(...copy.body.childNodes)
      } finally { frame.remove() }
    }
    await requestPrint()
    window.setTimeout(cleanup, 60_000)
  } catch (error) {
    cleanup()
    throw error
  }
}

import { Schema, type MarkSpec, type Node as ProseMirrorNode, type NodeSpec } from 'prosemirror-model'
import { bulletList, listItem, orderedList } from 'prosemirror-schema-list'
import { tableNodes } from 'prosemirror-tables'
import { publishedValueUnavailableHint } from './publishedValueHints'
import { isSafePortableLinkDestination } from './portableLink'

import { normalizeCitationItems } from './citation'

const identified = { id: { default: null } }

export function publishedValueDomAttributes(node: ProseMirrorNode, status: string = node.attrs.status): Record<string, string> {
  const { name, language, cellId } = node.attrs
  const attributes: Record<string, string> = {
    'data-dm-node': 'published-value',
    'data-dm-id': node.attrs.id ?? '',
    'data-name': name,
    'data-status': status,
  }
  if (cellId) attributes['data-cell'] = cellId
  if (language) attributes['data-language'] = language
  if (status === 'missing') {
    const hint = publishedValueUnavailableHint(name, language ?? undefined)
    attributes['data-publish-hint'] = hint
    attributes['aria-description'] = hint.replaceAll('\n', ' ')
    attributes.tabindex = '0'
  } else {
    const freshness = status === 'current' ? '' : ' needs to be refreshed'
    attributes.title = `Computed value ${name}${freshness}${cellId ? ` · ${cellId}` : ''}`
  }
  return attributes
}

function atomDOM(name: string, text: (node: Parameters<NonNullable<NodeSpec['toDOM']>>[0]) => string): NonNullable<NodeSpec['toDOM']> {
  return (node) => ['span', { 'data-dm-node': name, 'data-dm-id': node.attrs.id ?? '' }, text(node)]
}

const tableSpecs = tableNodes({
  tableGroup: 'block',
  cellContent: 'block+',
  cellAttributes: {
    alignment: {
      default: null,
      getFromDOM: (dom) => dom.getAttribute('data-alignment') || null,
      setDOMAttr: (value, attrs) => {
        if (value === 'left' || value === 'center' || value === 'right') {
          attrs['data-alignment'] = value
          attrs.style = `text-align: ${value}`
        }
      },
    },
  },
})

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  text: { group: 'inline' },
  paragraph: {
    attrs: { ...identified, section: { default: null } },
    content: 'inline*',
    group: 'block',
    parseDOM: [{ tag: 'p', getAttrs: (element) => ({ id: (element as HTMLElement).dataset.dmId ?? null, section: (element as HTMLElement).dataset.section ?? null }) }],
    toDOM: (node) => ['p', { 'data-dm-id': node.attrs.id ?? '', 'data-section': node.attrs.section ?? '' }, 0],
  },
  heading: {
    attrs: {
      ...identified,
      level: { default: 2, validate: 'number' },
      section: { default: null },
      label: { default: null },
      sourceAttributes: { default: null },
    },
    content: 'inline*',
    group: 'block',
    defining: true,
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
    toDOM: (node) => [`h${Math.min(6, Math.max(1, node.attrs.level))}`, {
      id: node.attrs.label ?? undefined,
      'data-dm-id': node.attrs.id ?? '',
      'data-section': node.attrs.section ?? '',
    }, 0],
  },
  blockquote: {
    attrs: identified,
    content: 'block+',
    group: 'block',
    defining: true,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM: (node) => ['blockquote', { 'data-dm-id': node.attrs.id ?? '' }, 0],
  },
  horizontal_rule: {
    attrs: identified,
    group: 'block',
    atom: true,
    parseDOM: [{ tag: 'hr' }],
    toDOM: (node) => ['hr', { 'data-dm-id': node.attrs.id ?? '' }],
  },
  bullet_list: { ...bulletList, attrs: identified, content: 'list_item+', group: 'block' },
  ordered_list: { ...orderedList, attrs: { ...identified, order: { default: 1, validate: 'number' } }, content: 'list_item+', group: 'block' },
  list_item: {
    ...listItem,
    attrs: { ...identified, checked: { default: null, validate: 'boolean|null' } },
    content: 'paragraph block*',
    parseDOM: [{
      tag: 'li',
      getAttrs: (element) => {
        const checked = (element as HTMLElement).getAttribute('data-task-checked')
        return { checked: checked === 'true' ? true : checked === 'false' ? false : null }
      },
    }],
    toDOM: (node) => ['li', typeof node.attrs.checked === 'boolean' ? { 'data-task-checked': String(node.attrs.checked) } : {}, 0],
  },
  equation_block: {
    attrs: { ...identified, tex: { default: '' }, label: { default: null }, captionMarkdown: { default: '' }, sourceAttributes: { default: null } },
    group: 'block',
    atom: true,
    isolating: true,
    parseDOM: [{ tag: 'figure[data-dm-node="equation"]' }],
    toDOM: (node) => ['figure', {
      id: node.attrs.label ?? undefined,
      'data-dm-node': 'equation',
      'data-dm-id': node.attrs.id ?? '',
      'data-label': node.attrs.label ?? '',
    }, ['code', node.attrs.tex]],
  },
  figure: {
    attrs: identified,
    content: 'image caption?',
    group: 'block',
    defining: true,
    isolating: true,
    parseDOM: [{ tag: 'figure[data-dm-node="figure"]' }],
    toDOM: (node) => ['figure', { 'data-dm-node': 'figure', 'data-dm-id': node.attrs.id ?? '' }, 0],
  },
  image: {
    attrs: {
      ...identified,
      src: { default: '' },
      // Missing descriptions inherit the caption. The shared editor omits
      // null attributes, so its schema must restore the same default.
      alt: { default: null },
      title: { default: null },
      label: { default: null },
      sourceAttributes: { default: null },
    },
    group: 'block',
    atom: true,
    draggable: true,
    parseDOM: [{ tag: 'img[src]', getAttrs: (element) => {
      const image = element as HTMLImageElement
      return {
        src: image.getAttribute('src'),
        alt: image.getAttribute('alt'),
        title: image.getAttribute('title'),
        label: image.dataset.label || image.id || null,
        sourceAttributes: image.dataset.sourceAttributes ?? null,
      }
    } }],
    toDOM: (node) => ['img', {
      id: node.attrs.label ?? undefined,
      src: node.attrs.src,
      alt: node.attrs.alt,
      title: node.attrs.title,
      'data-label': node.attrs.label ?? '',
      'data-source-attributes': node.attrs.sourceAttributes ?? '',
      'data-dm-id': node.attrs.id ?? '',
    }],
  },
  caption: {
    attrs: identified,
    content: 'inline*',
    group: 'block',
    parseDOM: [{ tag: 'figcaption' }],
    toDOM: (node) => ['figcaption', { 'data-dm-id': node.attrs.id ?? '' }, 0],
  },
  footnote_definition: {
    attrs: { ...identified, label: {}, contentMarkdown: { default: '' } },
    group: 'block',
    atom: true,
    isolating: true,
    parseDOM: [{ tag: 'aside[data-dm-node="footnote"]' }],
    toDOM: (node) => ['aside', { 'data-dm-node': 'footnote', 'data-dm-id': node.attrs.id ?? '', 'data-label': node.attrs.label }, node.attrs.contentMarkdown],
  },
  code_cell: {
    attrs: {
      ...identified,
      language: { default: 'text' },
      code: { default: '' },
      outputKind: { default: null },
      status: { default: 'stale' },
      attributes: { default: {} },
    },
    group: 'block',
    atom: true,
    isolating: true,
    selectable: true,
    parseDOM: [{ tag: 'section[data-dm-node="code-cell"]' }],
    toDOM: (node) => ['section', { 'data-dm-node': 'code-cell', 'data-dm-id': node.attrs.id ?? '', 'data-language': node.attrs.language }, ['pre', ['code', node.attrs.code]]],
  },
  output_block: {
    attrs: { ...identified, cellId: {}, kind: { default: 'markdown' }, markdown: { default: '' }, runHash: { default: null } },
    group: 'block',
    atom: true,
    isolating: true,
    parseDOM: [{ tag: 'section[data-dm-node="output"]', getAttrs: element => {
      const cellId = element.getAttribute('data-cell'), markdown = element.querySelector('pre')?.textContent
      if (!cellId || !markdown) return false
      return { cellId, markdown, id: element.getAttribute('data-dm-id') || null, kind: element.getAttribute('data-kind') || 'markdown', runHash: element.getAttribute('data-run') }
    } }],
    toDOM: (node) => ['section', { 'data-dm-node': 'output', 'data-dm-id': node.attrs.id ?? '', 'data-cell': node.attrs.cellId, 'data-kind': node.attrs.kind, 'data-run': node.attrs.runHash }, ['pre', node.attrs.markdown]],
  },
  raw_block: {
    attrs: { ...identified, raw: { default: '' }, format: { default: null } },
    group: 'block',
    atom: true,
    isolating: true,
    parseDOM: [{ tag: 'pre[data-dm-node="raw"]' }],
    toDOM: (node) => ['pre', { 'data-dm-node': 'raw', 'data-dm-id': node.attrs.id ?? '', 'data-format': node.attrs.format ?? '' }, ['code', node.attrs.raw]],
  },
  hard_break: {
    attrs: { paragraph: { default: false } },
    inline: true,
    group: 'inline',
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM: () => ['br'],
  },
  equation_inline: {
    attrs: { ...identified, tex: { default: '' } },
    inline: true,
    group: 'inline',
    atom: true,
    parseDOM: [{ tag: 'span[data-dm-node="equation-inline"]' }],
    toDOM: atomDOM('equation-inline', (node) => node.attrs.tex),
    leafText: (node) => node.attrs.tex,
  },
  published_value: {
    attrs: {
      ...identified,
      name: {},
      rendered: { default: 'Value unavailable' },
      cellId: { default: null },
      status: { default: 'missing' },
      language: { default: null },
    },
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    parseDOM: [{
      tag: 'span[data-dm-node="published-value"]',
      getAttrs(dom) {
        const name = dom.getAttribute('data-name')
        if (!name || !/^[A-Za-z_][\w.-]*$/.test(name)) return false
        return {
          name, rendered: dom.textContent || 'Value unavailable',
          cellId: dom.getAttribute('data-cell'), language: dom.getAttribute('data-language'),
          status: dom.getAttribute('data-status') || 'missing',
        }
      },
    }],
    toDOM: (node) => ['span', publishedValueDomAttributes(node), node.attrs.rendered],
    leafText: (node) => node.attrs.rendered,
  },
  citation: {
    attrs: {
      ...identified,
      keys: { default: [] },
      items: { default: [] },
      prefix: { default: '' },
      suffix: { default: '' },
      locator: { default: null },
      suppressAuthor: { default: false },
      rendered: { default: '' },
    },
    inline: true,
    group: 'inline',
    atom: true,
    selectable: true,
    parseDOM: [{
      tag: 'span[data-dm-node="citation"]',
      getAttrs(dom) {
        try {
          const items = normalizeCitationItems(JSON.parse(dom.getAttribute('data-citation-items') ?? 'null'))
          if (!items.length) return false
          return { id: crypto.randomUUID(), items, keys: items.map(item => item.citekey), rendered: dom.textContent }
        } catch { return false }
      },
    }],
    toDOM: (node) => ['span', {
      'data-dm-node': 'citation',
      'data-citation-items': JSON.stringify(normalizeCitationItems(node.attrs.items, node.attrs.keys)),
    }, node.attrs.rendered || `(${node.attrs.keys.join('; ')})`],
    leafText: (node) => node.attrs.rendered,
  },
  cross_reference: {
    attrs: { ...identified, target: {}, rendered: { default: '' } },
    inline: true,
    group: 'inline',
    atom: true,
    parseDOM: [{ tag: 'a[data-dm-node="cross-reference"]' }],
    toDOM: (node) => ['a', { href: `#${node.attrs.target}`, 'data-dm-node': 'cross-reference', 'data-dm-id': node.attrs.id ?? '' }, node.attrs.rendered || node.attrs.target],
    leafText: (node) => node.attrs.rendered || node.attrs.target,
  },
  footnote_reference: {
    attrs: { ...identified, label: {} },
    inline: true,
    group: 'inline',
    atom: true,
    parseDOM: [{ tag: 'sup[data-dm-node="footnote-reference"]' }],
    toDOM: (node) => ['sup', { 'data-dm-node': 'footnote-reference', 'data-dm-id': node.attrs.id ?? '' }, node.attrs.label],
    leafText: (node) => `[${node.attrs.label}]`,
  },
  review_wording: {
    inline: true,
    group: 'inline',
    content: 'inline*',
    marks: '_',
    selectable: false,
    isolating: true,
    attrs: { changeId: {}, anchorId: {}, prefix: { default: '' }, insertion: { default: false }, nested: { default: false } },
    toDOM: (node) => ['span', {
      'data-proposal-id': node.attrs.changeId,
      'data-review-anchor': node.attrs.anchorId,
    }, 0],
  },
  review_anchor: {
    attrs: { ...identified, anchorId: {}, edge: { default: 'point' }, affinity: { default: 'after' }, sourceAttributes: { default: null } },
    inline: true,
    group: 'inline',
    atom: true,
    selectable: false,
    toDOM: (node) => ['span', { 'data-dm-node': 'review-anchor', 'data-dm-id': node.attrs.id ?? '', 'data-anchor': node.attrs.anchorId, 'data-edge': node.attrs.edge }],
    leafText: () => '',
  },
  table: {
    ...tableSpecs.table,
    attrs: {
      ...tableSpecs.table.attrs,
      ...identified,
      captionMarkdown: { default: '' },
      label: { default: null },
      sourceAttributes: { default: null },
    },
  },
  table_row: { ...tableSpecs.table_row, attrs: identified },
  table_cell: { ...tableSpecs.table_cell, attrs: { ...tableSpecs.table_cell.attrs, ...identified } },
  table_header: { ...tableSpecs.table_header, attrs: { ...tableSpecs.table_header.attrs, ...identified } },
}

const marks: Record<string, MarkSpec> = {
  strong: {
    parseDOM: [{ tag: 'strong' }, { tag: 'b', getAttrs: (node) => (node as HTMLElement).style.fontWeight !== 'normal' && null }],
    toDOM: () => ['strong', 0],
  },
  emphasis: {
    parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }],
    toDOM: () => ['em', 0],
  },
  link: {
    attrs: { href: {}, title: { default: null } },
    inclusive: false,
    parseDOM: [{ tag: 'a[href]:not([data-dm-node])', getAttrs: (node) => ({ href: (node as HTMLElement).getAttribute('href'), title: (node as HTMLElement).getAttribute('title') }) }],
    toDOM: (mark) => ['a', { href: isSafePortableLinkDestination(mark.attrs.href) ? mark.attrs.href : null, title: mark.attrs.title }, 0],
  },
  code: {
    code: true,
    excludes: '_',
    parseDOM: [{ tag: 'code' }],
    toDOM: () => ['code', 0],
  },
}

export const manuscriptSchema = new Schema({ nodes, marks })

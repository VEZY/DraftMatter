import { Fragment } from 'prosemirror-model'
import { TextSelection, type EditorState } from 'prosemirror-state'
import { parseMarkdownImage } from './imageMarkdown'
import { manuscriptSchema } from './manuscriptSchema'
import { safeEmbeddedImageDataUrl } from './outputRenderer'
import { isSafePortableLinkDestination } from './portableLink'
import { parseStructuredManuscript } from './structuredManuscript'

const { nodes, marks } = manuscriptSchema

export function markdownTextInput(state: EditorState, from: number, to: number, input: string, id: (kind: string) => string) {
  if (from !== to || state.storedMarks?.length) return
  const $from = state.doc.resolve(from)
  if (!$from.parent.inlineContent || $from.parent.type.spec.code || $from.marks().length) return

  const prefix = $from.nodeBefore
  const text = (prefix?.isText && !prefix.marks.length ? prefix.text ?? '' : '') + input
  if ($from.parent.type === nodes.paragraph && $from.parentOffset === $from.parent.content.size
    && text.length - input.length === $from.parentOffset && text.endsWith(' ')) {
    const start = $from.before()
    const attrs = { id: $from.parent.attrs.id ?? id('paragraph') }
    if ($from.depth === 1) {
      const heading = /^(#{1,6}) $/.exec(text)
      if (heading) {
        const node = nodes.heading.createChecked({ ...attrs, level: heading[1].length })
        const transaction = state.tr.replaceWith(start, $from.after(), node)
        return transaction.setSelection(TextSelection.create(transaction.doc, start + 1))
      }

      const ordered = /^(\d{1,9})[.)] $/.exec(text)
      const bullet = /^[-+*] $/.test(text)
      const quote = text === '> '
      if (ordered || bullet || quote) {
        const paragraph = nodes.paragraph.createChecked($from.parent.attrs)
        const block = quote ? nodes.blockquote.createChecked({ id: id('quote') }, paragraph)
          : (ordered ? nodes.ordered_list : nodes.bullet_list).createChecked(
              { id: id('list'), ...(ordered ? { order: Number(ordered[1]) } : {}) },
              nodes.list_item.createChecked({ id: id('list-item') }, paragraph),
            )
        const transaction = state.tr.replaceWith(start, $from.after(), block)
        return transaction.setSelection(TextSelection.near(transaction.doc.resolve(start + 1), 1))
      }
    }

    const task = /^\[([ xX])\] $/.exec(text)
    if (task && $from.depth >= 3 && $from.node(-1).type === nodes.list_item && $from.index(-1) === 0) {
      const item = $from.node(-1)
      return state.tr.delete(from - $from.parentOffset, from)
        .setNodeMarkup($from.before(-1), undefined, { ...item.attrs, checked: task[1].toLowerCase() === 'x' })
    }
  }

  const markup = inlineMarkdownEnding(text)
  if (!markup || markup.start > text.length - input.length) return
  const start = from - (text.length - input.length - markup.start)
  return state.tr.replaceWith(start, from, manuscriptSchema.text(markup.content, markup.marks)).setStoredMarks([])
}

function inlineMarkdownEnding(text: string) {
  if (text.endsWith(')')) {
    const link = /\[([^\[\]\\\r\n]+)\]\(([^\s()]+)(?: +"([^"\r\n]*)")?\)$/.exec(text)
    if (link && !/[!\\]/.test(text[link.index - 1] ?? '') && isSafePortableLinkDestination(link[2])) {
      return { start: link.index, content: link[1], marks: [marks.link.create({ href: link[2], title: link[3] ?? null })] }
    }
    return
  }

  const marker = text.at(-1)
  if (marker !== '*' && marker !== '_' && marker !== '`') return
  const pattern = marker === '*' ? /(\*{1,3})([^*\r\n]+)\1$/
    : marker === '_' ? /(_{1,2})([^_\r\n]+)\1$/ : /(`)([^`\r\n]+)`$/
  const match = pattern.exec(text)
  if (!match) return
  const before = text[match.index - 1]
  if (before === marker || before === '\\' || (marker === '_' && before && /[\p{L}\p{N}]/u.test(before))) return
  if (marker !== '`' && match[2] !== match[2].trim()) return
  const styles = marker === '`' ? [marks.code.create()]
    : match[1].length === 1 ? [marks.emphasis.create()]
    : match[1].length === 2 ? [marks.strong.create()] : [marks.strong.create(), marks.emphasis.create()]
  return { start: match.index, content: match[2], marks: styles }
}

export function markdownImageOnEnter(state: EditorState, id: (kind: string) => string) {
  const { $from, empty } = state.selection
  if (!empty || $from.depth !== 1 || $from.parent.type !== nodes.paragraph
    || $from.parentOffset !== $from.parent.content.size || $from.parent.childCount !== 1
    || !$from.parent.firstChild?.isText || $from.parent.firstChild.marks.length) return
  const text = $from.parent.textContent
  const image = parseMarkdownImage(text)
  if (!image || (!isSafePortableLinkDestination(image.source) && !safeEmbeddedImageDataUrl(image.source))) return

  const figure = parseStructuredManuscript(text).document.firstChild
  if (figure?.type !== nodes.figure || !figure.firstChild) return
  const imageId = id('image')
  const children = [nodes.image.createChecked({ ...figure.firstChild.attrs, id: imageId })]
  if (figure.childCount > 1) children.push(nodes.caption.createChecked({ id: `${imageId}-caption` }, figure.child(1).content))
  const replacement = nodes.figure.createChecked({ id: id('figure') }, children)
  const paragraph = nodes.paragraph.createChecked({ id: id('paragraph') })
  const start = $from.before()
  const transaction = state.tr.replaceWith(start, $from.after(), Fragment.fromArray([replacement, paragraph]))
  return transaction.setSelection(TextSelection.create(transaction.doc, start + replacement.nodeSize + 1))
}

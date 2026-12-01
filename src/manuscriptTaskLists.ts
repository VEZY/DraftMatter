import type { Node as ProseMirrorNode } from 'prosemirror-model'
import { splitListItem } from 'prosemirror-schema-list'
import type { Command } from 'prosemirror-state'
import { Decoration } from 'prosemirror-view'
import { manuscriptSchema } from './manuscriptSchema'

const listItem = manuscriptSchema.nodes.list_item
const splitItem = splitListItem(listItem)
const splitTask = splitListItem(listItem, { checked: false })

export const splitManuscriptListItem: Command = (state, dispatch) => {
  const { $from } = state.selection
  if ($from.depth < 2 || $from.node(-1).type !== listItem || typeof $from.node(-1).attrs.checked !== 'boolean') {
    return splitItem(state, dispatch)
  }
  return splitTask(state, dispatch && ((transaction) => {
    const $next = transaction.selection.$from
    const item = $next.depth > 1 ? $next.node(-1) : undefined
    // At a split in the middle of a paragraph, ProseMirror copies the old item attributes.
    if (item?.type === listItem && typeof item.attrs.checked === 'boolean' && (item.attrs.checked || item.attrs.id)) {
      transaction.setNodeMarkup($next.before(-1), undefined, { ...item.attrs, id: null, checked: false })
    }
    dispatch(transaction)
  }))
}

export function taskCheckboxDecorations(document: ProseMirrorNode, isEditable: () => boolean) {
  const decorations: Decoration[] = []
  const editable = isEditable()
  document.descendants((node, position) => {
    if (node.type !== listItem || typeof node.attrs.checked !== 'boolean') return
    const { checked } = node.attrs
    const label = node.firstChild?.textContent.trim().slice(0, 120)
    decorations.push(Decoration.widget(position + 2, (view, getPos) => {
      const checkbox = view.dom.ownerDocument.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.className = 'structured-task-checkbox'
      checkbox.checked = checked
      checkbox.disabled = !editable
      checkbox.setAttribute('aria-label', label ? `Task: ${label}` : 'Task')
      checkbox.addEventListener('change', () => {
        const start = getPos()
        if (!isEditable() || start === undefined) {
          checkbox.checked = checked
          return
        }
        const $start = view.state.doc.resolve(start)
        const item = $start.depth > 1 ? $start.node(-1) : undefined
        if (item?.type !== listItem || typeof item.attrs.checked !== 'boolean') return
        const itemPosition = $start.before(-1)
        const restoreFocus = checkbox.ownerDocument.activeElement === checkbox
        view.dispatch(view.state.tr.setNodeMarkup(itemPosition, undefined, { ...item.attrs, checked: checkbox.checked }))
        const row = view.nodeDOM(itemPosition)
        if (restoreFocus && row instanceof HTMLElement) {
          row.querySelector<HTMLInputElement>(':scope > p > .structured-task-checkbox')?.focus({ preventScroll: true })
        }
      })
      return checkbox
    }, { key: `task:${checked}:${editable}:${label}`, side: -1, ignoreSelection: true, stopEvent: () => true }))
  })
  return decorations
}

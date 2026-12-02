import type { Node as ProseMirrorNode } from 'prosemirror-model'
import { TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { motionAwareScrollBehavior } from './accessibility'
import { isCrossReferenceTarget } from './crossReference'
import { manuscriptSchema } from './manuscriptSchema'
import { resolveSemanticReference } from './referenceIntegrity'

export function emphasizeSemanticNavigationTarget(target: HTMLElement, scrollTarget = target) {
  target.classList.add('semantic-navigation-target')
  const existingTabIndex = target.getAttribute('tabindex')
  if (existingTabIndex === null) target.tabIndex = -1
  scrollTarget.scrollIntoView?.({ behavior: motionAwareScrollBehavior(), block: 'center' })
  target.focus({ preventScroll: true })
  window.setTimeout(() => {
    target.classList.remove('semantic-navigation-target')
    if (existingTabIndex === null) target.removeAttribute('tabindex')
  }, 1_600)
}

export function objectReferenceTextPosition(document: ProseMirrorNode, position: number) {
  if (position < 0 || position > document.content.size) return false
  const resolved = document.resolve(position)
  const { paragraph, heading, table, footnote_definition } = manuscriptSchema.nodes
  if (resolved.parent.type !== paragraph && resolved.parent.type !== heading) return false
  for (let depth = 1; depth < resolved.depth; depth++) {
    if ([table, footnote_definition].includes(resolved.node(depth).type)) return false
  }
  return true
}

function button(owner: Document, text: string, action: () => void) {
  const element = owner.createElement('button')
  element.type = 'button'
  element.textContent = text
  element.addEventListener('click', action)
  return element
}

type ReferenceTarget = { id: string; kind: 'figure' | 'table'; name: string; label?: string }
type ReturnPoint = { object: HTMLElement; trigger: HTMLButtonElement; name: string }

export function createObjectReferenceNavigation(host: HTMLElement, isEditable: () => boolean,
  insert: (view: EditorView, objectId: string, position: number) => boolean) {
  const owner = host.ownerDocument
  const notice = owner.createElement('div')
  notice.className = 'object-reference-notice'
  const content = owner.createElement('div')
  const message = owner.createElement('span')
  message.setAttribute('aria-live', 'polite')
  const cancel = button(owner, 'Cancel', () => dismiss(true))
  const back = button(owner, '', () => dismiss(true))
  content.append(message, back, cancel)
  notice.append(content)
  notice.hidden = true
  host.prepend(notice)
  let active: { from: ReturnPoint; objectId?: string } | undefined
  let caret: { document: ProseMirrorNode; position: number } | undefined

  function dismiss(returnToObject = false) {
    const from = active?.from
    active = undefined
    notice.hidden = true
    host.classList.remove('placing-object-reference')
    if (!returnToObject || !from?.object.isConnected) return
    emphasizeSemanticNavigationTarget(from.object, from.trigger)
    from.trigger.focus({ preventScroll: true })
  }
  const escape = (event: KeyboardEvent) => {
    if (!active || event.key !== 'Escape') return
    if (!active.objectId && !notice.contains(event.target as Node)) return
    event.preventDefault()
    event.stopPropagation()
    dismiss(true)
  }
  owner.addEventListener('keydown', escape, true)

  function rememberCaret(view: EditorView) {
    const selection = owner.getSelection()
    if (owner.activeElement !== view.dom || !selection?.focusNode || !view.dom.contains(selection.focusNode)) return
    const position = view.posAtDOM(selection.focusNode, selection.focusOffset)
    caret = selection.isCollapsed && objectReferenceTextPosition(view.state.doc, position)
      ? { document: view.state.doc, position } : undefined
  }

  function visibleCaret(view: EditorView) {
    if (caret?.document !== view.state.doc) return undefined
    const rect = view.coordsAtPos(caret.position)
    const editor = view.dom.closest('.editor-area')?.getBoundingClientRect()
    const window = owner.defaultView!
    if (rect.bottom <= rect.top || rect.top < Math.max(0, editor?.top ?? 0)
      || rect.bottom > Math.min(window.innerHeight, editor?.bottom ?? window.innerHeight)
      || rect.left < Math.max(0, editor?.left ?? 0)
      || rect.right > Math.min(window.innerWidth, editor?.right ?? window.innerWidth)) return undefined
    return caret.position
  }

  return {
    rememberCaret,
    begin(view: EditorView, target: ReferenceTarget, from: ReturnPoint, position: number | undefined, document: ProseMirrorNode) {
      if (!isEditable()) return
      dismiss()
      if (position !== undefined && document === view.state.doc && visibleCaret(view) === position && insert(view, target.id, position)) return
      active = { from, objectId: target.id }
      message.textContent = 'Place the reference in your text.'
      cancel.hidden = false
      back.hidden = true
      notice.hidden = false
      host.classList.add('placing-object-reference')
      cancel.focus({ preventScroll: true })
    },
    reveal(reference: HTMLElement, from: ReturnPoint) {
      dismiss()
      active = { from }
      message.textContent = ''
      cancel.hidden = true
      back.textContent = `Back to ${from.name}`
      back.hidden = false
      notice.hidden = false
      emphasizeSemanticNavigationTarget(reference)
      reference.querySelector<HTMLAnchorElement>('.structured-cross-reference-link')?.focus({ preventScroll: true })
    },
    place(view: EditorView, event: MouseEvent) {
      if (!active?.objectId) return false
      if (!isEditable() || !active.from.object.isConnected) { dismiss(); return false }
      if (!(event.target instanceof Element) || !event.target.closest('p, h1, h2, h3, h4, h5, h6')
        || event.target.closest('button, a, input, textarea, select, [contenteditable="false"]')) return false
      const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
      if (position === undefined || !objectReferenceTextPosition(view.state.doc, position)) return false
      if (!insert(view, active.objectId, position)) return false
      dismiss()
      return true
    },
    placeAtSelection(view: EditorView) {
      const selection = view.state.selection
      if (!active?.objectId || !active.from.object.isConnected || !isEditable() || !(selection instanceof TextSelection) || !selection.empty) return false
      if (!insert(view, active.objectId, selection.head)) return false
      dismiss()
      return true
    },
    visibleCaret,
    checkAccess() { if (active?.objectId && !isEditable()) dismiss() },
    dispose() {
      dismiss()
      owner.removeEventListener('keydown', escape, true)
      notice.remove()
    },
  }
}

type ObjectReferenceNavigation = ReturnType<typeof createObjectReferenceNavigation>
let menuCount = 0

function referencesInText(view: EditorView, target: string) {
  const references: { element: HTMLElement; section: string; context: string }[] = []
  let section = 'Manuscript'
  view.state.doc.descendants((node, position) => {
    if (node.type === manuscriptSchema.nodes.review_wording) return false
    if (node.type === manuscriptSchema.nodes.heading && node.textContent.trim()) section = node.textContent.trim()
    if (node.type !== manuscriptSchema.nodes.cross_reference || node.attrs.target !== target) return true
    const element = view.nodeDOM(position)
    if (!(element instanceof HTMLElement)) return false
    const { parent, parentOffset } = view.state.doc.resolve(position)
    const before = parent.textBetween(0, parentOffset, ' ', ' ').trimStart()
    const after = parent.textBetween(parentOffset + node.nodeSize, parent.content.size, ' ', ' ').trimEnd()
    const excerpt = (text: string, start: boolean) => text.length <= 60 ? text : start ? `…${text.slice(-60)}` : `${text.slice(0, 60)}…`
    references.push({ element, section, context: excerpt(before, true) + (element.querySelector('a')?.textContent ?? '') + excerpt(after, false) })
    return false
  })
  return references
}

export function objectReferenceMenu(view: EditorView, object: HTMLElement, target: () => ReferenceTarget,
  isEditable: () => boolean, navigation: ObjectReferenceNavigation, copyReference?: (label: string) => void) {
  const owner = object.ownerDocument
  const window = owner.defaultView!
  const panel = owner.createElement('div')
  panel.className = 'object-reference-menu'
  panel.id = `object-reference-menu-${++menuCount}`
  panel.setAttribute('role', 'dialog')
  panel.tabIndex = -1
  const trigger = button(owner, 'Reference', open)
  trigger.className = 'object-reference-trigger'
  trigger.setAttribute('aria-controls', panel.id)
  trigger.setAttribute('aria-expanded', 'false')
  trigger.addEventListener('pointerdown', () => navigation.rememberCaret(view))

  function close(focus = false) {
    if (!panel.isConnected) return
    panel.remove()
    trigger.setAttribute('aria-expanded', 'false')
    owner.removeEventListener('pointerdown', outside, true)
    owner.removeEventListener('focusin', outside, true)
    window.removeEventListener('resize', reposition)
    window.removeEventListener('scroll', reposition, true)
    if (focus) trigger.focus({ preventScroll: true })
  }

  const outside = (event: Event) => {
    if (event.target !== trigger && !panel.contains(event.target as Node)) close()
  }
  function reposition() {
    const rect = trigger.getBoundingClientRect()
    const width = panel.offsetWidth
    const height = panel.offsetHeight
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
    panel.style.top = `${Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - height - 8))}px`
  }

  function open() {
    if (panel.isConnected) { close(true); return }
    const current = target()
    const document = view.state.doc
    const position = navigation.visibleCaret(view)
    const from = { object, trigger, name: current.name }
    panel.setAttribute('aria-label', `${current.name} reference actions`)
    panel.replaceChildren()
    if (isEditable()) {
      const insert = button(owner, 'Insert in text', () => {
        close()
        navigation.begin(view, current, from, position, document)
      })
      const prefix = current.kind === 'table' ? 'tbl-' : 'fig-'
      const validLabel = !current.label || (current.label.startsWith(prefix) && isCrossReferenceTarget(current.label)
        && resolveSemanticReference(document, current.label).status === 'valid')
      insert.disabled = !validLabel
      panel.append(insert)
      if (!validLabel) {
        const hint = owner.createElement('small')
        hint.textContent = `Give this ${current.kind} a unique ${prefix}… label in Edit.`
        panel.append(hint)
      }
    }
    if (current.label && isCrossReferenceTarget(current.label) && copyReference) {
      panel.append(button(owner, 'Copy reference', () => {
        const label = target().label
        if (label && isCrossReferenceTarget(label)) copyReference(label)
        close(true)
      }))
    }
    const count = current.label ? referencesInText(view, current.label).length : 0
    if (count) panel.append(button(owner, `Find in text (${count})`, () => {
      const label = target().label
      const matches = label ? referencesInText(view, label) : []
      const reveal = (element: HTMLElement) => { close(); navigation.reveal(element, from) }
      if (matches.length <= 1) {
        if (matches[0]) reveal(matches[0].element)
        else close(true)
        return
      }
      panel.replaceChildren(button(owner, 'Back to reference actions', () => { close(); open() }))
      for (const match of matches) {
        const result = button(owner, '', () => reveal(match.element))
        const section = owner.createElement('strong')
        section.textContent = match.section
        const excerpt = owner.createElement('span')
        excerpt.textContent = match.context
        result.append(section, excerpt)
        panel.append(result)
      }
      reposition()
      panel.querySelectorAll('button')[1]?.focus({ preventScroll: true })
    }))
    if (!panel.childElementCount) return
    owner.body.append(panel)
    reposition()
    trigger.setAttribute('aria-expanded', 'true')
    owner.addEventListener('pointerdown', outside, true)
    owner.addEventListener('focusin', outside, true)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    const firstAction = panel.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? panel
    firstAction.focus({ preventScroll: true })
  }

  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    close(true)
  })
  return { trigger, close, refresh() {
    const { name, label } = target()
    trigger.setAttribute('aria-label', `Reference ${name}`)
    const editable = isEditable()
    const canCopy = Boolean(label && isCrossReferenceTarget(label) && copyReference)
    let hasReferences = false
    if (label && !editable && !canCopy) view.state.doc.descendants(node => {
      if (node.type === manuscriptSchema.nodes.cross_reference && node.attrs.target === label) hasReferences = true
      return !hasReferences && node.type !== manuscriptSchema.nodes.review_wording
    })
    trigger.hidden = !editable && !canCopy && !hasReferences
  } }
}

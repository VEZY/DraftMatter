import { readFile } from 'node:fs/promises'
import { decideFromToolbar, setTrackChanges } from './writing-tools'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { createDecoder, readVarString, readVarUint, readVarUint8Array } from 'lib0/decoding'
import { startSharedManuscript } from './shared-manuscript'
import { selectRenderedTextWithMouse } from './rendered-selection'

function manuscriptText(paragraph: Locator) {
  return paragraph.evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement
    copy.querySelectorAll('.ProseMirror-yjs-cursor').forEach((cursor) => cursor.remove())
    return copy.textContent
  })
}

test('two collaborators see one amended replacement and stay at the passage under review', async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(60_000)
  const source = [
    '# Water in the canopy', ...Array.from({ length: 24 }, (_, index) =>
      `## Plot ${index + 1}\n\nAt this site, the team recorded water loss from leaves throughout the season.`),
    '## Results', 'The canopy retained more water under shade.', '## Interpretation',
    'The measurements reflect the balance between interception and evaporation.',
  ].join('\n\n') + '\n'
  const shared = await startSharedManuscript(browser, baseURL!, source)
  try {
    const author = await shared.open('owner')
    const reader = await shared.open('editor')
    const readerActions = reader.getByRole('group', { name: 'Review tracked changes' })
    await expect(readerActions).toBeHidden()
    await setTrackChanges(author)
    await reader.getByRole('button', { name: 'Review options', exact: true }).click()
    await reader.getByRole('button', { name: 'In text', exact: true }).click()
    await reader.getByRole('button', { name: 'Close review options' }).click()

    const passage = (page: Page) => page.locator('.ProseMirror p').filter({ hasText: 'The canopy retained' })
    const readerPassage = passage(reader)
    const authorPassage = passage(author)
    await readerPassage.scrollIntoViewIfNeeded()
    await selectRenderedTextWithMouse(author, authorPassage, 'more')
    await author.keyboard.type('less')
    const wording = author.locator('.dm-review-wording')
    await expect(wording).toHaveText('less')
    await expect(author.locator('.structured-editor-content [contenteditable="true"]')).toHaveCount(0)
    await expect(author.getByRole('textbox', { name: 'Rendered manuscript editor' })).toBeFocused()
    const proposalId = await wording.getAttribute('data-proposal-id')
    expect(proposalId).toBeTruthy()
    const remote = readerPassage.locator('.dm-review-proposal')
    await expect(remote).toHaveText('less')
    await expect(readerActions).toBeVisible()
    await expect(authorPassage).toBeInViewport()
    await expect(readerPassage).toBeInViewport()
    await wording.click()
    await author.keyboard.press('ControlOrMeta+a')
    await author.keyboard.type('slightly less')
    await expect(wording).toHaveText('slightly less')
    await expect(wording).toHaveAttribute('data-proposal-id', proposalId!)
    await expect(remote).toHaveText('slightly less')
    await expect(readerPassage).toContainText('more')
    await expect(readerPassage).toBeInViewport()
    await expect(authorPassage).toBeInViewport()
    await reader.screenshot({ path: testInfo.outputPath('shared-track-changes.png') })

    const heading = await reader.locator('.ProseMirror').getByRole('heading', { name: 'Results' }).boundingBox()
    const card = await reader.locator('.review-margin [data-review-balloon]').first().boundingBox()
    if (!heading || !card) throw new Error('The review passage and its margin card must be visible.')
    const x = Math.max(0, Math.floor(heading.x) - 14)
    const y = Math.max(0, Math.floor(heading.y) - 14)
    await reader.screenshot({ path: testInfo.outputPath('shared-track-changes-detail.png'), clip: {
      x, y, width: Math.ceil(card.x + card.width) - x + 10, height: Math.ceil(card.y + card.height) - y + 12,
    } })

    // Also type at a caret just before existing prose, with no text selected.
    const interpretation = (page: Page) => page.locator('.ProseMirror p').filter({ hasText: 'The measurements reflect' })
    // Return to the author's window after capturing the reader's view.
    await author.bringToFront()
    await selectRenderedTextWithMouse(author, interpretation(author), 'evaporation')
    await expect(author.getByRole('textbox', { name: 'Rendered manuscript editor' })).toBeFocused()
    await author.keyboard.press('ArrowLeft')
    await expect.poll(() => author.evaluate(() => window.getSelection()?.isCollapsed)).toBe(true)
    await author.keyboard.type('transpiration and ')
    await expect(interpretation(author).locator('.dm-review-wording')).toHaveText('transpiration and ')
    await expect(interpretation(reader).locator('.dm-review-proposal')).toHaveText('transpiration and')
    await expect(interpretation(reader)).toContainText('evaporation')

    const observer = await shared.open('viewer')
    await expect(observer.locator(`[data-review-balloon="${proposalId}"]`)).toContainText('slightly less')
    await expect(observer.getByRole('button', { name: /^(Accept|Reject) and go to next change$/ })).toHaveCount(0)

    // The inserted words also serve as the anchor for a reader in margin view.
    await expect(interpretation(observer).locator('.dm-review-insertion')).toHaveText('transpiration and')
    await expect(interpretation(observer).locator('.dm-review-point')).toHaveCount(0)
    expect(await interpretation(observer).locator('.dm-review-insertion').textContent()).toBe('transpiration and ')

    const toolbar = reader.locator('.topbar')
    const insertionId = await interpretation(author).locator('.dm-review-wording').getAttribute('data-proposal-id')
    expect(insertionId).toBeTruthy()
    await decideFromToolbar(toolbar.getByRole('button', { name: 'Accept and go to next change' }))
    await expect(reader.locator(`[data-review-balloon="${proposalId}"]`)).toHaveCount(0)
    await expect.poll(() => manuscriptText(readerPassage)).toBe('The canopy retained slightly less water under shade.')
    await expect(interpretation(reader)).toBeInViewport()
    await reader.getByRole('button', { name: 'Review options', exact: true }).click()
    const viewOptions = reader.getByRole('dialog', { name: 'Review options' })
    await viewOptions.getByRole('button', { name: 'Final preview' }).click()
    await expect(interpretation(reader)).toContainText('transpiration and evaporation')
    await expect(interpretation(author).locator('.dm-review-wording')).toHaveText('transpiration and ')
    await viewOptions.getByRole('button', { name: 'In text', exact: true }).click()
    await viewOptions.getByRole('button', { name: 'Close review options' }).click()
    await decideFromToolbar(toolbar.getByRole('button', { name: 'Reject and go to next change' }))
    for (const page of [author, reader, observer]) {
      await expect(page.locator(`[data-review-balloon="${proposalId}"]`)).toHaveCount(0)
      await expect(page.locator(`[data-review-balloon="${insertionId}"]`)).toHaveCount(0)
      await expect(page.getByRole('group', { name: 'Review tracked changes' })).toBeHidden()
      await expect.poll(() => manuscriptText(passage(page))).toBe('The canopy retained slightly less water under shade.')
      await expect(passage(page).locator('.dm-review-proposal')).toHaveCount(0)
      await expect.poll(() => manuscriptText(interpretation(page))).toBe('The measurements reflect the balance between interception and evaporation.')
    }
    await setTrackChanges(author, false)
    const firstIntro = author.locator('.ProseMirror p').first()
    await selectRenderedTextWithMouse(author, firstIntro, 'leaves')
    await author.keyboard.type('stems')
    await expect(reader.locator('.ProseMirror p').first()).toContainText('water loss from stems')
    await reader.bringToFront()
    await reader.keyboard.press('ControlOrMeta+z')
    await expect(observer.locator(`[data-review-balloon="${insertionId}"]`)).toContainText('transpiration')
    await reader.keyboard.press('ControlOrMeta+z')
    await expect(observer.locator(`[data-review-balloon="${proposalId}"]`)).toContainText('slightly less')
    await expect(readerPassage).toContainText('more')
    await reader.keyboard.press('ControlOrMeta+Shift+z')
    await reader.keyboard.press('ControlOrMeta+Shift+z')
    await expect.poll(() => manuscriptText(authorPassage)).toBe('The canopy retained slightly less water under shade.')
    await author.bringToFront()
    await selectRenderedTextWithMouse(author, authorPassage, 'slightly less')
    await author.keyboard.type('much less')
    await expect.poll(() => manuscriptText(readerPassage)).toBe('The canopy retained much less water under shade.')
    const lateReader = await shared.open('viewer')
    await expect.poll(() => manuscriptText(passage(lateReader))).toBe('The canopy retained much less water under shade.')
    await expect.poll(() => manuscriptText(interpretation(lateReader))).toBe('The measurements reflect the balance between interception and evaporation.')
    await expect(lateReader.locator('.ProseMirror p').first()).toContainText('water loss from stems')
    await expect(lateReader.locator('[data-review-balloon]')).toHaveCount(0)
  } finally {
    await shared.close()
  }
})

test('withdrawing all inserted lines updates collaborators and undo restores the same proposal', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Study\n\nFirst passage.\n\nWe asked why.\n')
  try {
    const author = await shared.open('owner'), reader = await shared.open('editor')
    await author.bringToFront()
    await setTrackChanges(author)
    const first = (page: Page) => page.locator('.structured-editor-content > p').first()
    await selectRenderedTextWithMouse(author, first(author), 'First passage.')
    await author.keyboard.press('ArrowRight')
    for (const line of ['note one', 'note two', 'note three']) {
      await author.keyboard.press('Enter')
      await author.keyboard.type(line)
    }
    const wording = first(author).locator('.dm-review-wording')
    const id = await wording.getAttribute('data-proposal-id')
    const card = (page: Page) => page.locator(`[data-review-balloon="${id}"]`)
    await expect(card(reader)).toContainText('note three')
    await wording.click()
    await author.keyboard.press('ControlOrMeta+a')
    await author.keyboard.press('Backspace')
    for (const page of [author, reader]) {
      await expect(card(page)).toHaveCount(0)
      await expect.poll(() => manuscriptText(first(page))).toBe('First passage.')
      await expect.poll(() => manuscriptText(first(page).locator('xpath=following-sibling::p[1]'))).toBe('We asked why.')
    }
    await author.keyboard.press('ControlOrMeta+z')
    for (const page of [author, reader]) {
      await expect(card(page)).toContainText('note three')
      await expect(first(page).locator(`[data-proposal-id="${id}"]`)).toHaveText('note onenote twonote three')
    }
  } finally { await shared.close() }
})

test('a coauthor can reject and then accept a join after three suggested lines without losing the next paragraph', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Study\n\nFirst passage.\n\nWe asked why.\n')
  try {
    const author = await shared.open('owner'), reviewer = await shared.open('editor')
    const paragraphs = (page: Page) => page.locator('.structured-editor-content > p')
    const joinCard = (page: Page) => page.locator('[data-review-balloon]').filter({ hasText: 'Paragraph break' })
    await author.bringToFront()
    await setTrackChanges(author)
    await selectRenderedTextWithMouse(author, paragraphs(author).first(), 'First passage.')
    await author.keyboard.press('ArrowRight')
    for (const line of ['note one', 'note two', 'note three']) {
      await author.keyboard.press('Enter')
      await author.keyboard.type(line)
    }

    for (const decision of ['Reject', 'Accept'] as const) {
      await author.bringToFront()
      await selectRenderedTextWithMouse(author, paragraphs(author).filter({ hasText: 'We asked' }), 'We')
      await author.keyboard.press('ArrowLeft')
      await author.keyboard.press('Backspace')
      const card = joinCard(reviewer)
      await expect(card).toHaveCount(1)
      await reviewer.bringToFront()
      await card.locator('.proposal-option').click()
      await card.getByRole('button', { name: decision, exact: true }).click()
      await expect(joinCard(author)).toHaveCount(0)
      await expect(paragraphs(author)).toHaveCount(decision === 'Reject' ? 2 : 1)
    }
    const wording = reviewer.locator('[data-review-balloon]').filter({ hasText: 'note three' })
    await expect(wording).toContainText('Alice Green')
    await wording.locator('.proposal-option').click()
    await wording.getByRole('button', { name: 'Accept', exact: true }).click()
    const lateReader = await shared.open('viewer')
    for (const page of [author, reviewer, lateReader]) {
      await expect(page.locator('[data-review-balloon]')).toHaveCount(0)
      await expect(paragraphs(page).first()).toHaveText('First passage.')
      await expect(paragraphs(page).last()).toContainText('note threeWe asked why.')
      await expect(page.locator('.structured-editor-content')).toContainText('note one')
      await expect(page.locator('.structured-editor-content')).toContainText('note two')
    }
  } finally { await shared.close() }
})

test('a shared author can split their pending join and keep typing before the original paragraph after a peer edit', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!,
    '# Introduction\n\nOur first observation.\n\nWe asked why.\n\n## Methods\n\nThe protocol was recorded.\n')
  try {
    const author = await shared.open('owner'), peer = await shared.open('editor')
    const editor = (page: Page) => page.locator('.structured-editor-content')
    const passage = (page: Page, text: string) => editor(page).locator(':scope > p').filter({ hasText: text })
    const join = (page: Page) => page.locator('[data-review-balloon]').filter({ hasText: 'Paragraph break' })
    await author.bringToFront()
    await setTrackChanges(author)
    await selectRenderedTextWithMouse(author, passage(author, 'Our first observation.'), 'observation.')
    await author.keyboard.press('ArrowRight')
    for (const line of ['note one', 'note two', 'One last observation']) {
      await author.keyboard.press('Enter')
      await author.keyboard.type(line)
    }
    await selectRenderedTextWithMouse(author, passage(author, 'We asked why.'), 'We')
    await author.keyboard.press('ArrowLeft')
    await author.keyboard.press('Backspace')
    await expect(join(peer)).toHaveCount(1)

    await peer.bringToFront()
    await selectRenderedTextWithMouse(peer, passage(peer, 'The protocol was recorded.'), 'recorded')
    await peer.keyboard.type('revised')
    await expect.poll(() => manuscriptText(passage(author, 'The protocol'))).toBe('The protocol was revised.')
    await author.bringToFront()
    await author.keyboard.press('Enter')
    await expect(join(peer)).toHaveCount(0)
    await author.keyboard.type('AgaiX')
    const following = passage(author, 'We asked why.')
    await expect(following.locator('.dm-review-wording')).toHaveText('AgaiX')
    await author.keyboard.press('Backspace')
    await author.keyboard.type('n ')
    const lateViewer = await shared.open('viewer')
    for (const page of [author, peer, lateViewer]) {
      await expect(join(page)).toHaveCount(0)
      await expect(page.locator('[data-review-balloon]')).toHaveCount(2)
      await expect.poll(() => manuscriptText(passage(page, 'We asked why.'))).toBe('Again We asked why.')
      await expect(passage(page, 'One last observation')).not.toContainText('Again')
      await expect.poll(() => manuscriptText(passage(page, 'The protocol'))).toBe('The protocol was revised.')
    }
  } finally { await shared.close() }
})

test('accepting immediately after typing includes the latest shared wording', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Measurements\n\nWe recorded one mark.\n')
  try {
    const owner = await shared.open('owner')
    let watchingDecision = false
    let viewerUpdates = 0
    const peer = await shared.open('viewer', (page) => page.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => {
        if (!watchingDecision || !Buffer.isBuffer(payload)) return
        const decoder = createDecoder(payload)
        readVarString(decoder) // Hocuspocus document routing key
        if (readVarUint(decoder) === 0 && readVarUint(decoder) === 2) viewerUpdates++ // incremental Yjs sync update
      })
    }))
    await owner.bringToFront()
    await setTrackChanges(owner)
    const passage = (page: Page) => page.locator('.ProseMirror p').filter({ hasText: 'We recorded one mark' })
    await selectRenderedTextWithMouse(owner, passage(owner), 'mark')
    await owner.keyboard.press('ArrowRight')
    await owner.keyboard.type('e')
    const field = passage(owner).locator('.dm-review-wording')
    await expect(field).toHaveText('e')
    const accept = owner.getByRole('button', { name: 'Accept and go to next change' })
    await expect(accept).toBeVisible()
    await expect(passage(peer).locator('.dm-review-insertion')).toHaveText('e')
    watchingDecision = true
    // Take the normal toolbar action in the same turn as the browser input.
    await accept.evaluate((button) => {
      document.addEventListener('input', () => queueMicrotask(() => (button as HTMLButtonElement).click()), { once: true })
    })
    await owner.keyboard.press('r')
    await expect(accept).toHaveAttribute('data-tooltip', 'Accept and go to next change')
    await accept.click()
    await expect.poll(() => manuscriptText(passage(owner))).toBe('We recorded one marker.')
    await expect.poll(() => manuscriptText(passage(peer))).toBe('We recorded one marker.')
    await expect(owner.locator('[data-review-balloon]')).toHaveCount(0)
    await expect(peer.locator('[data-review-balloon]')).toHaveCount(0)
    const latePeer = await shared.open('viewer')
    await expect.poll(() => manuscriptText(passage(latePeer))).toBe('We recorded one marker.')
    await expect(latePeer.locator('[data-review-balloon]')).toHaveCount(0)
    expect(viewerUpdates).toBe(0)
  } finally {
    await shared.close()
  }
})

test('collaborators see remote cursors and only publish their own presence', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# One\n\nWe write here.\n')
  const outgoingUsers: string[] = []
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor', (page) => page.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => {
        if (!Buffer.isBuffer(payload)) return
        const frame = createDecoder(payload)
        readVarString(frame) // document routing key
        if (readVarUint(frame) !== 1) return // Hocuspocus awareness
        const states = createDecoder(readVarUint8Array(frame))
        const count = readVarUint(states)
        for (let i = 0; i < count; i++) {
          readVarUint(states) // Yjs client ID
          readVarUint(states) // awareness clock
          const state = JSON.parse(readVarString(states))
          if (state?.user?.id) outgoingUsers.push(state.user.id)
        }
      })
    }))
    // The remote caret includes the display name in the middle of the paragraph's DOM text.
    const passage = (page: Page) => page.locator('.structured-editor-content > p')
    await passage(owner).click()
    await owner.keyboard.press('ArrowLeft')
    await expect(passage(editor).locator('.ProseMirror-yjs-cursor')).toHaveCount(1)
    await passage(editor).click()
    await expect.poll(() => outgoingUsers.filter((id) => id === 'bea').length).toBeGreaterThan(1)
    expect(new Set(outgoingUsers)).toEqual(new Set(['bea']))
  } finally {
    await shared.close()
  }
})

test('editing another author’s suggestion tracks only the nested words through both decisions', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Measurements\n\nWe reported some findings.\n')
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor')
    const passage = (page: Page) => page.locator('.structured-editor-content > p').filter({ hasText: 'We reported' })
    const parentText = 'that each language addresses a different task'
    await owner.bringToFront()
    await setTrackChanges(owner)
    await selectRenderedTextWithMouse(owner, passage(owner), 'some findings')
    await owner.keyboard.type(parentText)
    const parent = owner.locator('.dm-review-wording')
    await expect(parent).toHaveText(parentText)
    const parentId = await parent.getAttribute('data-proposal-id')

    await editor.bringToFront()
    await setTrackChanges(editor)
    const original = editor.locator(`[data-proposal-id="${parentId}"]`)
    await expect(original).toHaveText(parentText)
    await selectRenderedTextWithMouse(editor, original, 'each language')
    await editor.keyboard.type('each of these languages')
    const inserted = editor.locator('.dm-review-nested-insertion.dm-review-wording')
    await expect(inserted).toHaveText('of these languages')
    await expect.poll(() => inserted.evaluate(element =>
      element.closest('.structured-editor-content') === document.activeElement
        && element.contains(document.getSelection()?.focusNode ?? null),
    )).toBe(true)
    await expect(original.locator('.dm-review-nested-deletion')).toHaveText('language')
    const childId = await inserted.getAttribute('data-proposal-id')
    const childCard = (page: Page) => page.locator(`[data-review-balloon="${childId}"]`)
    await expect(childCard(owner).locator('del')).toHaveText('language')
    await expect(childCard(owner).locator('ins')).toHaveText('of these languages')
    await expect(owner.locator(`[data-review-balloon="${parentId}"] ins`)).toHaveText(parentText)
    await childCard(owner).locator('.proposal-option').click()
    await expect(childCard(owner).getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0)

    await owner.bringToFront()
    await decideFromToolbar(owner.getByRole('button', { name: 'Accept and go to next change' }))
    await expect(editor.locator(`[data-review-balloon="${parentId}"]`)).toHaveCount(0)
    await expect(childCard(editor).locator('.status-pill')).toHaveText('Open')
    await expect(passage(editor).locator('.dm-review-kind-replace')).toHaveText('language')
    await expect(passage(editor)).toContainText('addresses a different task')

    await owner.keyboard.press('ControlOrMeta+z')
    await expect(editor.locator('.dm-review-nested-insertion')).toContainText('of these languages')
    await owner.keyboard.press('ControlOrMeta+Shift+z')
    await expect(editor.locator('.dm-review-nested-insertion')).toHaveCount(0)
    await expect(passage(editor).locator('.dm-review-kind-replace')).toHaveText('language')

    const late = await shared.open('viewer')
    await expect(passage(late).locator('.dm-review-proposal')).toHaveText('of these languages')
    await owner.bringToFront()
    await decideFromToolbar(owner.getByRole('button', { name: 'Accept and go to next change' }))
    await expect.poll(() => manuscriptText(passage(late))).toBe('We reported that each of these languages addresses a different task.')
    await expect(passage(late).locator('.dm-review-proposal')).toHaveCount(0)
    await expect(childCard(editor)).toHaveCount(0)
  } finally {
    await shared.close()
  }
})

test('a delayed nested edit reaches the room after another author accepts its parent', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# One\n\nWe write here.\n')
  let paused = false
  const outgoing: Array<() => void> = [], incoming: Array<() => void> = []
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor', page => page.routeWebSocket(url => url.host !== new URL(baseURL!).host, socket => {
      const peer = socket.connectToServer()
      socket.onMessage(message => {
        if (paused) outgoing.push(() => peer.send(message))
        else peer.send(message)
      })
      peer.onMessage(message => {
        if (paused) incoming.push(() => socket.send(message))
        else socket.send(message)
      })
    }))
    const passage = (page: Page) => page.locator('.structured-editor-content > p')
    await owner.bringToFront()
    await setTrackChanges(owner)
    await selectRenderedTextWithMouse(owner, passage(owner), 'write')
    await owner.keyboard.type('publish')
    await expect(passage(editor).locator('.dm-review-wording')).toHaveText('publish')
    await editor.bringToFront()
    await setTrackChanges(editor)
    paused = true
    await selectRenderedTextWithMouse(editor, passage(editor).locator('.dm-review-wording'), 'lish')
    await editor.keyboard.press('Backspace')
    await expect(passage(editor).locator('.dm-review-nested-deletion')).toHaveText('lish')
    await owner.bringToFront()
    await decideFromToolbar(owner.getByRole('button', { name: 'Accept and go to next change' }))
    const viewer = await shared.open('viewer')
    await expect.poll(() => manuscriptText(passage(viewer))).toBe('We publish here.')
    await expect(viewer.locator('[data-review-balloon]')).toHaveCount(0)
    paused = false
    for (const deliver of [...outgoing, ...incoming]) deliver()
    const child = owner.locator('[data-review-balloon]').filter({ hasText: 'Bea Stone' })
    await expect(child.locator('del')).toHaveText('lish')
    await decideFromToolbar(owner.getByRole('button', { name: 'Accept and go to next change' }))
    for (const page of [owner, editor, viewer]) {
      await expect.poll(() => manuscriptText(passage(page))).toBe('We pub here.')
      await expect(page.locator('[data-review-balloon]')).toHaveCount(0)
    }
  } finally { await shared.close() }
})

test('shares a comment on the exact wording of another author’s pending suggestion', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Measurements\n\nWe recorded one mark.\n')
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor')
    await owner.bringToFront()
    await setTrackChanges(owner)
    await selectRenderedTextWithMouse(owner, owner.locator('.structured-editor-content > p'), 'mark')
    await owner.keyboard.type('date')
    await editor.bringToFront()
    const proposal = editor.locator('.dm-review-proposal')
    await expect(proposal).toHaveText('date')
    await selectRenderedTextWithMouse(editor, proposal, 'at')
    await editor.getByRole('button', { name: 'Add comment to selection' }).click()
    const comment = editor.getByRole('textbox', { name: 'Comment', exact: true })
    await comment.fill('Please check the middle letters.')
    await comment.press('ControlOrMeta+Enter')
    await owner.bringToFront()
    const balloon = owner.locator('[data-review-balloon]').filter({ hasText: 'Please check the middle letters.' })
    await balloon.getByText('Please check the middle letters.').click()
    await expect(owner.locator('.dm-review-wording .dm-review-proposal-comment.dm-review-active')).toHaveText('at')
    await decideFromToolbar(owner.getByRole('button', { name: 'Accept and go to next change' }))
    await editor.bringToFront()
    await expect(editor.locator('.dm-review-wording')).toHaveCount(0)
    await editor.locator('[data-review-balloon]').getByText('Please check the middle letters.').click()
    await expect(editor.locator('.structured-editor-content .dm-review-thread.dm-review-active')).toHaveText('at')
  } finally {
    await shared.close()
  }
})

test('three authors revise across nested wording and ordinary prose in the complete example', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const shared = await startSharedManuscript(browser, baseURL!, await readFile('src/fixtures/projects/alpha-article/paper.qmd', 'utf8'))
  try {
    const alice = await shared.open('owner')
    const bea = await shared.open('editor')
    const jo = await shared.open('coauthor')
    const passage = (page: Page) => page.locator('.structured-editor-content > p').filter({ hasText: 'Drought phenotyping is a useful demonstration' })
    await alice.bringToFront()
    await setTrackChanges(alice)
    await selectRenderedTextWithMouse(alice, passage(alice), 'publication')
    await alice.keyboard.type('research')
    await expect(passage(alice).locator('.dm-review-wording')).toHaveText('research')

    await bea.bringToFront()
    await setTrackChanges(bea)
    await selectRenderedTextWithMouse(bea, passage(bea).locator('.dm-review-wording'), 'research')
    await bea.keyboard.type('field study')
    await expect(passage(bea).locator('.dm-review-nested-insertion')).toHaveText('field study')

    await jo.bringToFront()
    await setTrackChanges(jo)
    await selectRenderedTextWithMouse(jo, passage(jo), 'study object')
    await jo.keyboard.type('notes')
    const cards = (page: Page, name: string) => page.locator('[data-review-balloon]').filter({ has: page.locator('.proposal-author strong', { hasText: name }) })
    await expect(cards(alice, 'Jo Moss').filter({ has: alice.locator('ins', { hasText: 'notes' }) })).toHaveCount(1)
    for (const [author, count] of [['Alice Green', 1], ['Bea Stone', 1], ['Jo Moss', 2]] as const) {
      await expect(cards(alice, author)).toHaveCount(count)
      await expect(cards(jo, author)).toHaveCount(count)
    }
    await jo.getByRole('button', { name: 'Review options', exact: true }).click()
    const options = jo.getByRole('dialog', { name: 'Review options' })
    await options.getByLabel('Filter changes and comments by author').selectOption({ label: 'Jo Moss' })
    await expect(passage(jo).locator('.dm-review-wording[title="Suggested by Jo Moss"]')).toHaveText('notes')
    await expect(passage(jo).locator('.dm-review-wording[title="Suggested by Bea Stone"]')).toBeVisible()
    await expect(passage(jo).locator('.dm-review-wording[title="Suggested by Alice Green"]')).toBeVisible()
    await options.getByRole('button', { name: 'Close review options' }).click()
    await alice.bringToFront()
    for (const author of ['Alice Green', 'Bea Stone', 'Jo Moss', 'Jo Moss']) {
      const card = cards(alice, author).first()
      await card.locator('.proposal-option').click()
      await card.getByRole('button', { name: 'Accept', exact: true }).click()
    }
    const reader = await shared.open('viewer')
    for (const page of [alice, bea, jo, reader]) {
      await expect.poll(() => manuscriptText(passage(page))).toContain('several kinds of field notes. It also makes')
      await expect(passage(page).locator('.dm-review-proposal')).toHaveCount(0)
    }
  } finally { await shared.close() }
})

test('deleting from original prose into proposed wording leaves both revisions independently reviewable', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Field study\n\nWe found data today.\n')
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor')
    const paragraph = (page: Page) => page.locator('.structured-editor-content > p')
    await owner.bringToFront()
    await setTrackChanges(owner)
    await selectRenderedTextWithMouse(owner, paragraph(owner), 'data')
    await owner.keyboard.type('water cycle')
    await selectRenderedTextWithMouse(owner, paragraph(owner), 'today')
    await owner.keyboard.press('ArrowRight')
    await editor.bringToFront()
    await setTrackChanges(editor)
    await expect(paragraph(editor).locator('.dm-review-wording')).toHaveText('water cycle')
    await selectRenderedTextWithMouse(editor, paragraph(editor), 'found datawater')
    await editor.keyboard.press('Backspace')
    const revisions = owner.locator('[data-review-balloon]').filter({ hasText: 'Bea Stone' })
    await expect(revisions).toHaveCount(2)
    await expect.poll(async () => (await revisions.locator('del').allTextContents()).sort()).toEqual(['found ', 'water'])
    await owner.bringToFront()
    for (let count = 2; count; count--) {
      const current = revisions.first()
      await current.locator('.proposal-option').click()
      await current.getByRole('button', { name: 'Reject', exact: true }).click()
      await expect(revisions).toHaveCount(count - 1)
    }
    await owner.keyboard.press('ControlOrMeta+z')
    await expect(revisions).toHaveCount(1)
    await owner.keyboard.press('ControlOrMeta+Shift+z')
    await expect(revisions).toHaveCount(0)
    await decideFromToolbar(owner.getByRole('button', { name: 'Accept and go to next change' }))
    await expect.poll(() => manuscriptText(paragraph(editor))).toBe('We found water cycle today.')
  } finally { await shared.close() }
})

for (const [kind, selector, markdown] of [
  ['heading', 'h2', '## We found dry soil today. {#results}'],
  ['list item', 'li > p', '* We found dry soil today.\n* We found dry soil today.'],
  ['numbered list item', 'li > p', '9) We found dry soil today.\n10) We found dry soil today.'],
]) {
  test(`two authors revise across suggested and original words in a ${kind}`, async ({ browser, baseURL }) => {
    const shared = await startSharedManuscript(browser, baseURL!, '# Study\n\n' + markdown + '\n')
    try {
      const owner = await shared.open('owner'), editor = await shared.open('editor')
      const blocks = (page: Page) => page.locator('.structured-editor-content ' + selector)
      const cards = (name: string) => owner.locator('[data-review-balloon]').filter({ hasText: name })
      await owner.bringToFront()
      await setTrackChanges(owner)
      await selectRenderedTextWithMouse(owner, blocks(owner).last(), 'dry')
      await owner.keyboard.type('very wet')
      await editor.bringToFront()
      await setTrackChanges(editor)
      await expect(blocks(editor).last().locator('.dm-review-wording')).toHaveText('very wet')
      await selectRenderedTextWithMouse(editor, blocks(editor).last(), 'wet soil')
      await editor.keyboard.type('cold clay')
      await expect(cards('Alice Green')).toHaveCount(1)
      await expect(cards('Bea Stone')).toHaveCount(2)
      // The first keystroke creates both cards. Review after Bea's complete
      // wording has reached Alice, so this tests ordered decisions.
      await expect(cards('Bea Stone').locator('ins')).toHaveText('cold clay')
      for (const author of ['Alice Green', 'Bea Stone', 'Bea Stone']) {
        const card = cards(author).first()
        const changeId = await card.getAttribute('data-review-balloon')
        await card.locator('.proposal-option').click()
        await card.getByRole('button', { name: 'Accept', exact: true }).click()
        await expect(editor.locator(`[data-review-balloon="${changeId}"]`)).toHaveCount(0)
      }
      const reader = await shared.open('viewer')
      await expect.poll(() => manuscriptText(blocks(reader).last())).toBe('We found very cold clay today.')
      if (kind === 'heading') await expect(blocks(reader)).toHaveAttribute('id', 'results')
      else await expect.poll(() => manuscriptText(blocks(reader).first())).toBe('We found dry soil today.')
      if (kind === 'numbered list item') await expect(reader.locator('.structured-editor-content ol')).toHaveAttribute('start', '9')
    } finally { await shared.close() }
  })
}

for (const sameWord of [false, true]) {
  test(`authors concurrently replacing ${sameWord ? 'the same word' : 'different words'} keep both proposals and both names`, async ({ browser, baseURL }) => {
    const shared = await startSharedManuscript(browser, baseURL!, '# Observations\n\nWater rose.\n\nRoots grew.\n')
    try {
      const owner = await shared.open('owner')
      const editor = await shared.open('editor')
      for (const [page, text] of [[owner, 'rose'], [editor, sameWord ? 'rose' : 'grew']] as const) {
        await page.bringToFront()
        await setTrackChanges(page)
        await selectRenderedTextWithMouse(page, page.locator('.structured-editor-content > p').filter({ hasText: text }), text)
      }
      const second = sameWord ? 'increased' : 'spread'
      await Promise.all([owner.keyboard.type('fell'), editor.keyboard.type(second)])
      const late = await shared.open('viewer')
      for (const page of [owner, editor, late]) {
        const cards = page.locator('[data-review-balloon]')
        await expect(cards.filter({ hasText: 'Alice Green' }).locator('ins')).toHaveText('fell')
        await expect(cards.filter({ hasText: 'Bea Stone' }).locator('ins')).toHaveText(second)
      }
    } finally { await shared.close() }
  })
}

test('pasting paragraphs across another author’s wording and normal prose keeps the paragraph boundary', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Study\n\nWe found dry soil today.\n')
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor')
    const paragraph = (page: Page) => page.locator('.structured-editor-content > p').filter({ hasText: 'We found' })
    await owner.bringToFront()
    await setTrackChanges(owner)
    await selectRenderedTextWithMouse(owner, paragraph(owner), 'dry')
    await owner.keyboard.type('very wet')
    await editor.bringToFront()
    await setTrackChanges(editor)
    await expect(paragraph(editor).locator('.dm-review-wording')).toHaveText('very wet')
    await selectRenderedTextWithMouse(editor, paragraph(editor), 'wet soil')
    await paragraph(editor).evaluate(element => {
      const data = new DataTransfer()
      data.setData('text/plain', 'cold water.\nIt rained')
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await expect(paragraph(editor).locator('.dm-review-nested-insertion br')).toHaveCount(1)
    await owner.bringToFront()
    for (const author of ['Alice Green', 'Bea Stone', 'Bea Stone']) {
      const card = owner.locator('[data-review-balloon]').filter({ hasText: author }).first()
      await card.locator('.proposal-option').click()
      await card.getByRole('button', { name: 'Accept', exact: true }).click()
    }
    const late = await shared.open('viewer')
    await expect.poll(() => manuscriptText(paragraph(late))).toBe('We found very cold water.')
    await expect(late.locator('.structured-editor-content > p').filter({ hasText: 'It rained today.' })).toHaveCount(1)
  } finally { await shared.close() }
})

test('replacing a range from another author’s suggestion into the next paragraph merges the paragraphs on acceptance', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Study\n\nWe found dry soil.\n\nWet roots grew.\n')
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor')
    const paragraphs = (page: Page) => page.locator('.structured-editor-content > p')
    await owner.bringToFront()
    await setTrackChanges(owner)
    await selectRenderedTextWithMouse(owner, paragraphs(owner).first(), 'dry')
    await owner.keyboard.type('very rich')
    await editor.bringToFront()
    await setTrackChanges(editor)
    await expect(paragraphs(editor).first().locator('.dm-review-wording')).toHaveText('very rich')
    await selectRenderedTextWithMouse(editor, paragraphs(editor).first().locator('.dm-review-wording'), 'rich')
    // Extend the selection to the word at the start of the next paragraph.
    const selection = () => editor.evaluate(() => getSelection()?.toString().replace(/\s+/g, ' '))
    for (let index = 0; index < 24 && await selection() !== 'rich soil. Wet'; index++) {
      await editor.keyboard.press('Shift+ArrowRight')
    }
    await expect.poll(selection).toBe('rich soil. Wet')
    await editor.keyboard.type('long')
    const bea = owner.locator('[data-review-balloon]').filter({ hasText: 'Bea Stone' })
    await expect(bea).toHaveCount(2)
    await owner.bringToFront()
    for (const author of ['Alice Green', 'Bea Stone', 'Bea Stone']) {
      const card = owner.locator('[data-review-balloon]').filter({ hasText: author }).first()
      await card.locator('.proposal-option').click()
      await card.getByRole('button', { name: 'Accept', exact: true }).click()
    }
    const late = await shared.open('viewer')
    await expect(paragraphs(late)).toHaveCount(1)
    await expect.poll(() => manuscriptText(paragraphs(late))).toBe('We found very long roots grew.')
  } finally { await shared.close() }
})

test('accepting a change spanning bold prose and another author’s insertion preserves bold exactly once', async ({ browser, baseURL }) => {
  const shared = await startSharedManuscript(browser, baseURL!, '# Study\n\nWe found **before** today.\n')
  try {
    const owner = await shared.open('owner')
    const editor = await shared.open('editor')
    const passage = (page: Page) => page.locator('.structured-editor-content > p')
    await owner.bringToFront()
    await setTrackChanges(owner)
    await selectRenderedTextWithMouse(owner, passage(owner), 'today')
    await owner.keyboard.press('ArrowLeft')
    await owner.keyboard.type('more ')
    await expect(passage(owner).locator('.dm-review-wording')).toHaveText('more')
    await selectRenderedTextWithMouse(owner, passage(owner), 'today')
    await owner.keyboard.press('ArrowRight')
    await editor.bringToFront()
    await setTrackChanges(editor)
    await selectRenderedTextWithMouse(editor, passage(editor), 'fore mo')
    await editor.keyboard.type('X')
    await owner.bringToFront()
    for (const author of ['Alice Green', 'Bea Stone', 'Bea Stone']) {
      const card = owner.locator('[data-review-balloon]').filter({ hasText: author }).first()
      await card.locator('.proposal-option').click()
      await card.getByRole('button', { name: 'Accept', exact: true }).click()
    }
    const reader = await shared.open('viewer')
    await expect.poll(() => manuscriptText(passage(reader))).toBe('We found beXre today.')
    await expect(passage(reader).locator('strong')).toHaveText('beX')
  } finally { await shared.close() }
})

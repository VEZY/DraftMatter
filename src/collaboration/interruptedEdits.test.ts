// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { discardInterruptedEdit, interruptedEditsFor, keepInterruptedEdits } from './interruptedEdits'

it('offers in-memory copies only to the same signed-in author with access to the project', () => {
  const project = { serviceUrl: 'https://sync.example.test', profile: { userId: 'alice' }, workspaceId: 'lab', projectId: 'paper' }
  const edits = [{ path: 'methods.md', content: 'Unsubmitted text' }, { path: 'data.csv', content: '' }]
  keepInterruptedEdits(project, edits)
  for (const other of [{ serviceUrl: 'https://other.example.test' }, { profile: { userId: 'bob' } }, { workspaceId: 'collaborator' }, { projectId: 'other' }]) {
    expect(interruptedEditsFor([{ ...project, ...other }])).toEqual([])
  }
  expect(interruptedEditsFor([])).toEqual([])
  const recovered = interruptedEditsFor([project])
  expect(recovered).toMatchObject(edits)
  expect(localStorage.length).toBe(0)
  expect(sessionStorage.length).toBe(0)
  recovered.forEach(item => discardInterruptedEdit(item.key))
  expect(interruptedEditsFor([project])).toEqual([])
})

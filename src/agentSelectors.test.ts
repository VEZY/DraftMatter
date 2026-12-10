import { describe, expect, it } from 'vitest'
import { resolveDocumentSelector } from './agentSelectors'
import { parseStructuredManuscript } from './structuredManuscript'

describe('visible-text quote selectors', () => {
  it('finds a quote spanning link and emphasis marks with its surrounding context', () => {
    const document = parseStructuredManuscript('Before ([Björk *and* Solomon, 2013](https://doi.org/10.1016/j.joi.2013.09.001)). After.').document
    const quote = '(Björk and Solomon, 2013)'
    const target = resolveDocumentSelector(document, { kind: 'quote', quote, prefix: 'Before ', suffix: '. After.' })
    expect(document.textBetween(target.position, target.position + quote.length)).toBe(quote)
  })

  it('retains ambiguity and occurrence handling across differently formatted matches', () => {
    const document = parseStructuredManuscript('Same **text**. Same text.').document
    expect(() => resolveDocumentSelector(document, { kind: 'quote', quote: 'Same text' })).toThrow(/matched 2 locations/i)
    const first = resolveDocumentSelector(document, { kind: 'quote', quote: 'Same text', occurrence: 1 })
    const second = resolveDocumentSelector(document, { kind: 'quote', quote: 'Same text', occurrence: 2 })
    expect(second.position).toBeGreaterThan(first.position)
  })

  it('does not silently skip citation objects or paragraph boundaries', () => {
    for (const source of ['Left [@vezy2024] right', 'Left\n\nright']) {
      const document = parseStructuredManuscript(source).document
      expect(() => resolveDocumentSelector(document, { kind: 'quote', quote: 'Left  right' })).toThrow(/not found/i)
    }
  })
})

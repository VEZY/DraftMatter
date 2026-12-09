export function normalizedOrcidValue(value) {
  return value.trim().replace(/^https?:\/\/(?:www\.)?orcid\.org\//i, '').toUpperCase()
}

export function normalizePublicationOrcid(value) {
  const normalized = normalizedOrcidValue(value)
  if (!normalized) return undefined
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(normalized)) throw new Error('ORCID identifiers use the form 0000-0000-0000-0000.')
  const digits = normalized.replaceAll('-', '')
  let total = 0
  for (const digit of digits.slice(0, 15)) total = (total + Number(digit)) * 2
  const remainder = (12 - (total % 11)) % 11
  const checksum = remainder === 10 ? 'X' : String(remainder)
  if (digits.at(-1) !== checksum) throw new Error('The ORCID check digit is invalid.')
  return normalized
}

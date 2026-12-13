export interface Paper {
  previousVersionDoi?: string
  independentFromDoi?: string
  projectArchive?: string
  projectUploadId?: string
  html: string
  title: string
  authors: Array<string | { name: string; orcid?: string; affiliations?: string[] }>
}
export interface StagedArchive {
  id: string
  size: number
  sha256: string
  open(): AsyncIterable<Uint8Array>
}
export interface Publication {
  conceptDoi?: string
  doi: string
  reader: string
  record: string
}
export interface Job {
  id: number
  path: string
  series?: string
  version?: number
  bucket?: string
  doi?: string
  done?: boolean
}
export class PublicationInputError extends Error {}
export class DepositError extends Error {
  status: number
}
export class ReaderUnavailable extends Error {}
export function previousPublication(options: { production?: boolean; doi: string; request?: typeof fetch }): Promise<{
  doi: string
  title: string
  authors: string[]
  version: number
}>
export function createDeposit(config: {
  production?: boolean
  readerOrigin: string
  localOrigin?: string
  request?: typeof fetch
  artifacts(paper: Pick<Paper, 'title' | 'html'> & { authors: string[] }, result: Publication, version: string): Promise<{ html: string; pdf: Uint8Array }>
}): (params: {
  token: string
  paper: Paper
  stagedArchive?: StagedArchive
  load(key: string): Promise<Job | undefined>
  save(key: string, job: Job): Promise<void>
}) => Promise<Publication>

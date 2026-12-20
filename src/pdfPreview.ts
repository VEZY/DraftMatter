import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { PdfPreviewDataFactory } from './pdfPreviewResources'

GlobalWorkerOptions.workerSrc = workerUrl
export const MAX_CANVAS_PIXELS = 16_000_000
export const MAX_CANVAS_EDGE = 8192
export const MAX_PDF_BYTES = 32 * 1024 * 1024
export const pdfErrorMessage = (error: unknown) => error instanceof Error && error.name === 'PasswordException'
  ? 'This PDF is password protected. Open it in your PDF reader to view it.'
  : 'This PDF could not be displayed. It may be damaged or use an unsupported format.'

export function loadPdfPreview(bytes: Uint8Array) {
  return getDocument({
    // PDF.js transfers ownership of this buffer to the worker. Preserve the tab's bytes for downloads.
    data: Uint8Array.from(bytes),
    BinaryDataFactory: PdfPreviewDataFactory,
    useWorkerFetch: false,
    useSystemFonts: false,
    enableXfa: false,
    disableWorkerRendering: true,
    maxImageSize: MAX_CANVAS_PIXELS,
    canvasMaxAreaInBytes: MAX_CANVAS_PIXELS * 4,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    verbosity: 0,
  })
}

/** A transient thumbnail only. The manuscript, sync and file viewer keep the original PDF. */
export async function firstPdfPage(bytes: Uint8Array, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted()
  const task = loadPdfPreview(bytes)
  const canvas = document.createElement('canvas')
  const destroy = () => { void task.destroy().catch(() => {}) }
  signal.addEventListener('abort', destroy, { once: true })
  try {
    const pdf = await task.promise
    const page = await pdf.getPage(1)
    signal.throwIfAborted()
    const { width, height } = page.getViewport({ scale: 1 })
    if (!(width > 0 && height > 0 && Number.isFinite(width + height))) throw new Error('Invalid PDF page size')
    const viewport = page.getViewport({ scale: 1600 / Math.max(width, height) })
    if (!(viewport.width > 0 && viewport.height > 0 && Number.isFinite(viewport.width + viewport.height))) throw new Error('Invalid PDF page size')
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))
    const render = page.render({ canvas, viewport })
    const cancel = () => render.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try { await render.promise } finally { signal.removeEventListener('abort', cancel); page.cleanup() }
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not render the PDF figure.')), 'image/png')
    })
  } catch (error) {
    throw new Error(pdfErrorMessage(error))
  } finally {
    signal.removeEventListener('abort', destroy)
    if (!signal.aborted) destroy()
    canvas.width = 0; canvas.height = 0
  }
}

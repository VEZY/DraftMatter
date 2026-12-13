import { useRef, useState } from 'react'
import { Icon } from './Icon'
import { renderPreprintHeader } from './preprintHeader'
import { PublicationFrame } from './PublicationFrame'
import { bytesToBase64 } from './sharedEditor/projectResources'

export function PreprintPreview({ renderPublication, version, mode, disabled }: {
  renderPublication: () => Promise<string>
  version?: number
  mode: 'practice' | 'sandbox' | 'public'
  disabled?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [preview, setPreview] = useState('')
  const [rendering, setRendering] = useState(false)
  const [error, setError] = useState('')
  const practice = mode === 'practice'
  async function open() {
    setRendering(true)
    setError('')
    try {
      const [html, response] = await Promise.all([renderPublication(), fetch(import.meta.env.BASE_URL + 'draftmatter-pencil-lockup.svg')])
      if (!response.ok) throw new Error('Could not load the preprint logo.')
      const logo = bytesToBase64(new Uint8Array(await response.arrayBuffer()))
      setPreview(renderPreprintHeader(html, logo, version))
      dialog.current?.showModal()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not render the manuscript.') }
    finally { setRendering(false) }
  }
  return <>
    <button className="zenodo-preview" type="button" disabled={disabled || rendering} onClick={() => void open()}>
      <Icon name="eye" size={16} />{rendering ? 'Rendering manuscript…' : 'Preview publication'}
    </button>
    {practice && preview && <small role="status">Practice complete. A real deposit provides a DOI and a public Zenodo record.</small>}
    <dialog ref={dialog} className="tour-preprint-dialog" aria-label="Preprint preview" onCancel={event => event.stopPropagation()}>
      <div className="tour-preprint-heading">
        <strong>Preprint preview · {practice ? 'Practice' : mode === 'sandbox' ? 'Sandbox test' : 'Public deposit'}</strong>
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close preview"><Icon name="close" /></button>
      </div>
      {preview && <PublicationFrame source={preview} title={practice ? 'Practice preprint preview' : 'Publication preview'} />}
    </dialog>
    {error && <small role="alert">{error}</small>}
  </>
}

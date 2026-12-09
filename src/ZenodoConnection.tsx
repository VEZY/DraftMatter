import { useCallback, useEffect, useRef, useState } from 'react'
import type { ZenodoAccountClient, ZenodoStatus } from './collaboration/serviceClient'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { authorizeZenodo } from './zenodoAuthorization'

export function useZenodoConnection(client?: ZenodoAccountClient | null) {
  const [status, setStatus] = useState<ZenodoStatus>()
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const operation = useRef<AbortController | null>(null)
  const check = useCallback(async () => {
    const current = controller.current
    if (!client || !current) return
    try {
      const result = await client.zenodoStatus()
      if (!current.signal.aborted) { setStatus(result); setNotice('') }
    } catch {
      if (!current.signal.aborted) { setStatus(undefined); setNotice('Could not check the Zenodo connection.') }
    }
  }, [client])
  useEffect(() => {
    const current = new AbortController()
    controller.current = current
    setStatus(undefined); setWorking(false); setNotice('')
    void check()
    window.addEventListener('focus', check)
    return () => { current.abort(); operation.current?.abort(); window.removeEventListener('focus', check) }
  }, [check])
  async function change(disconnect = false) {
    const current = controller.current
    if (!current || !status?.available || !client) return
    const action = new AbortController()
    operation.current = action
    setNotice(''); setWorking(true)
    try {
      if (disconnect) await client.disconnectZenodo()
      else if (isTauri()) {
        const url = status.webSettingsUrl && new URL(status.webSettingsUrl)
        if (!url || url.protocol !== 'https:' || url.pathname !== '/settings/security' || url.username || url.password) {
          throw new Error('Open DraftMatter in your browser and connect Zenodo in Settings → Password and connections.')
        }
        await invoke('plugin:opener|open_url', {url: url.href})
        setNotice('Complete the connection in your browser, then return to this window.')
        return
      } else await authorizeZenodo(client, status.environment, action.signal)
      if (!current.signal.aborted) await check()
    } catch (e) {
      if (!current.signal.aborted) setNotice(e instanceof Error ? e.message : 'Zenodo connection failed.')
    } finally { if (!current.signal.aborted) { operation.current = null; setWorking(false) } }
  }
  return {status, notice, working, check, change, cancel: () => operation.current?.abort()}
}

export function ZenodoAccountSettings({client}: {client: ZenodoAccountClient}) {
  const {status, notice, working, check, change, cancel} = useZenodoConnection(client)
  return <section className="settings-fields zenodo-account" aria-label="Zenodo">
    <h3>Zenodo{status?.environment === 'sandbox' ? ' Sandbox' : ''}</h3>
    <p>Connect your Zenodo account to publish a paper as a preprint with a DOI. You choose when to publish.</p>
    {status?.connected && <p>Account connected</p>}
    {status?.available ? <button disabled={working} onClick={() => void change(status.connected)}>{working ? 'Please wait…' : status.connected ? 'Disconnect Zenodo' : 'Connect Zenodo'}</button>
      : status ? <p>Zenodo publishing is unavailable on this server.</p>
      : !notice && <p role="status">Checking connection…</p>}
    {working && !status?.connected && <button onClick={cancel}>Cancel connection</button>}
    {notice && <p role="alert">{notice} {!status && <button onClick={() => void check()}>Retry</button>}</p>}
  </section>
}

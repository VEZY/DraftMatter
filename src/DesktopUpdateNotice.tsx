import { BundleType, getBundleType, getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { createContext, useContext, type ReactNode, useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'
import { publicDesktopRelease } from '../website/githubReleases'



export function isNewerDesktopVersion(candidate: string, installed: string) {
  const pattern = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/
  const stages = ['alpha', 'beta', 'rc']
  const parts = (match: RegExpExecArray) => [
    Number(match[1]), Number(match[2]), Number(match[3]),
    match[4] ? stages.indexOf(match[4]) : stages.length, Number(match[5] ?? 0),
  ]
  const next = pattern.exec(candidate)
  const current = pattern.exec(installed)
  if (!next || !current) return false
  const previous = parts(current)
  const latest = parts(next)
  const difference = latest.findIndex((value, index) => value !== previous[index])
  return difference !== -1 && latest[difference] > previous[difference]
}

const UpdateControl = createContext<ReactNode>(null)

export function DesktopUpdateButton() {
  return useContext(UpdateControl)
}

export function DesktopUpdateNotice({ save, children }: { save: () => Promise<boolean>; children: ReactNode }) {
  const [version, setVersion] = useState<string>()
  const [dismissed, setDismissed] = useState<string>()
  const [problem, setProblem] = useState('')
  const [debian, setDebian] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    let current: AbortController | undefined
    const check = () => {
      if (current) return
      const request = new AbortController()
      current = request
      const timeout = window.setTimeout(() => request.abort(), 15000)
      void Promise.all([getVersion(), publicDesktopRelease(request.signal)])
        .then(async ([installed, release]) => {
          if (active && release && isNewerDesktopVersion(release.version, installed)) {
            if (await getBundleType() === BundleType.Deb) {
              if (active && release.groups.some(group => group.platform === 'Linux' && group.installers.some(item => item.format === 'DEB'))) {
                setDebian(true)
                setVersion(release.version)
              }
              return
            }
            const ready = await invoke<string | null>('prepare_desktop_update', { version: release.version })
            if (active && ready) setVersion(ready)
          }
        })
        .catch(() => { /* An offline launch should leave the editor available. */ })
        .finally(() => { window.clearTimeout(timeout); current = undefined })
    }
    const startup = window.setTimeout(check, 3000)
    const interval = window.setInterval(check, 60 * 60 * 1000)
    return () => {
      active = false
      current?.abort()
      window.clearTimeout(startup)
      window.clearInterval(interval)
    }
  }, [])

  const label = `DraftMatter ${version} ${debian ? 'is available' : 'is ready to install'}`
  const control = !version || version === dismissed ? null : <aside className="desktop-update-notice" aria-label="DraftMatter update"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false) }}
    onKeyDown={event => {
      if (event.key === 'Escape' && expanded) {
        event.stopPropagation()
        setExpanded(false)
        trigger.current?.focus()
      }
    }}>
    <button className="desktop-update-trigger" ref={trigger} aria-label={label} data-label={label} aria-expanded={expanded}
      aria-controls={expanded ? 'desktop-update-options' : undefined} onClick={() => setExpanded(!expanded)}>
      <Icon name="update" />
    </button>
    {expanded && <div className="desktop-update-options" id="desktop-update-options">
    <strong role="status">DraftMatter {version} {debian ? 'is available' : 'is ready to install'}</strong>
    {debian ? <>
      <small>Open the new .deb package with your software installer to update DraftMatter.</small>
      <button onClick={() => {
        void invoke('plugin:opener|open_url', { url: 'https://www.draftmatter.eu/#download' })
          .catch(() => setProblem('Visit www.draftmatter.eu/#download to download the Debian package.'))
      }}>Download .deb</button>
    </> : <button disabled={busy} onClick={async () => {
      setBusy(true)
      setProblem('')
      try {
        if (await save()) await invoke('install_desktop_update')
        else setProblem('Save your manuscript before restarting.')
      } catch {
        setProblem('The update could not be installed. Your work is still open.')
      } finally { setBusy(false) }
    }}>Restart to update</button>}
    <button disabled={busy} onClick={() => { setExpanded(false); setDismissed(version) }}>Later</button>
    {problem && <small role="alert">{problem}</small>}
    </div>}
  </aside>
  return <UpdateControl.Provider value={control}>{children}</UpdateControl.Provider>
}

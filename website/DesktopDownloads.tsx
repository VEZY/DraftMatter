import { useEffect, useRef, useState } from 'react'
import { detectDownloadPlatform } from './downloadPlatform'
import { Icon } from '../src/Icon'
import { publicDesktopRelease, releasesUrl, repositoryUrl, type DesktopDownloadRelease } from './githubReleases'

type DownloadState = { status: 'loading' | 'error' | 'empty' } | { status: 'ready'; release: DesktopDownloadRelease }

const platformHelp: Record<string, string> = {
  macOS: 'Find your chip in Apple menu → About This Mac.',
  Windows: 'Choose EXE for a personal install or MSI for managed deployment.',
  Linux: 'Choose DEB for Debian or Ubuntu, or use the portable AppImage.',
}

export function DesktopDownloads() {
  const heading = useRef<HTMLHeadingElement>(null)
  const [state, setState] = useState<DownloadState>({ status: 'loading' })

  const [device, setDevice] = useState<Awaited<ReturnType<typeof detectDownloadPlatform>>>({})
  const [download, setDownload] = useState<{ label: string; url: string }>()

  useEffect(() => {
    let active = true
    void detectDownloadPlatform(navigator).then(device => { if (active) setDevice(device) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Download DraftMatter Desktop'
    heading.current?.focus({ preventScroll: true })
    document.documentElement.scrollTop = 0
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setState({ status: 'error' })
    }, 15000)
    publicDesktopRelease(controller.signal)
      .then(release => {
        if (!controller.signal.aborted) setState(release ? { status: 'ready', release } : { status: 'empty' })
      })
      .catch(() => { if (!controller.signal.aborted) setState({ status: 'error' }) })
      .finally(() => window.clearTimeout(timeout))
    return () => {
      controller.abort()
      window.clearTimeout(timeout)
      document.title = previousTitle
    }
  }, [])

  const groups = state.status === 'ready' ? state.release.groups : []
  const deviceGroup = groups.find(group => group.platform === device.platform)
  const preferred = deviceGroup?.installers.filter(installer => installer.processor === device.processor)
  const renderGroups = (items: typeof groups) => <div className="downloads-platforms">
    {items.map(({ platform, installers }) => <section key={platform} aria-label={platform}>
      <h2>{platform}</h2>
      <p>{platformHelp[platform]}</p>
      <ul>{installers.map(({ processor, format, url }) => {
        const label = `${platform} for ${processor} (${format})`
        return <li key={url}>
          <a href={url} aria-label={`Download ${label}`} target="_blank" rel="noopener noreferrer"
            onClick={() => setDownload({ label, url })}>
            <span>{processor}<small>{format}</small></span><Icon name="download" size={16} />
          </a>
        </li>
      })}</ul>
    </section>)}
  </div>
  return <section id="download" className="desktop-downloads" aria-labelledby="downloads-title">
    <h1 id="downloads-title" ref={heading} tabIndex={-1}>Download DraftMatter Desktop</h1>
    <p className="downloads-intro">Write and run computations on your computer. You can work on local papers without an account.</p>
    {state.status === 'ready' ? <>
      <div className="downloads-version"><strong>Version {state.release.version}</strong><a href={state.release.url}>Release notes</a></div>
      {download && <p className="downloads-state" role="status">
        Download requested for {download.label}. GitHub may take a moment to respond. <a href={download.url} target="_blank" rel="noopener noreferrer">Retry download</a>
      </p>}
      {deviceGroup ? <>
        {renderGroups([{ ...deviceGroup, installers: preferred?.length ? preferred : deviceGroup.installers }])}
        <details className="downloads-other"><summary>Other installers</summary>{renderGroups(groups)}</details>
      </> : renderGroups(groups)}
    </> : <p className="downloads-state" role="status">
      {state.status === 'loading' && 'Checking published installers…'}
      {state.status === 'empty' && 'The first desktop installers will appear here when they are published.'}
      {state.status === 'error' && 'The installer list is temporarily unavailable. Check GitHub Releases for the published files.'}
    </p>}
    <nav className="downloads-resources" aria-label="Installation resources">
      <a href={`${repositoryUrl}/blob/${state.status === 'ready' ? state.release.tag : 'main'}/docs/installation.md`}>Installation guide</a>
      {state.status === 'ready' && state.release.checksums && <a href={state.release.checksums}>SHA-256 checksums</a>}
      <a href={releasesUrl}>GitHub Releases</a>
    </nav>
    <a className="downloads-web-link" href="https://app.draftmatter.eu/">Open the web app<Icon name="arrowRight" size={15} /></a>
  </section>
}

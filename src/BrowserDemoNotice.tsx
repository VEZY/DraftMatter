import './browserDemo.css'

export function BrowserDemoNotice({ onStartTour }: { onStartTour?: () => void }) {
  return (
    <aside className="browser-demo-notice" aria-label="Interactive example">
      <div><strong>Interactive example</strong><span>Edit freely. Changes stay in this tab and disappear when you reload.</span></div>
      <nav aria-label="Example actions">
        {onStartTour && <button type="button" onClick={onStartTour}>Start guided tour</button>}
        <a href="/demo">Reset example</a>
        <a href="/">Back to your papers</a>
      </nav>
    </aside>
  )
}

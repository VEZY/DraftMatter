import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Icon } from './Icon'
import { parsePublicationMetadata } from './publicationMetadata'
import exampleManuscript from '../examples/draftmatter-software-paper/paper.qmd?raw'
import outcomeFigure from '../examples/draftmatter-software-paper/figures/reproduction.svg'
import outcomes from '../examples/draftmatter-software-paper/data/outcomes.csv?raw'
import references from '../examples/draftmatter-software-paper/references.json'

const auditReference = references.find(reference => reference.id === 'hardwicke2018')!
const exampleTitle = parsePublicationMetadata(exampleManuscript).title
const counts = outcomes.trim().split(/\r?\n/).slice(1).map(row => {
  const [outcome, count] = row.split(',')
  return { outcome, count: Number(count) }
})
const unaided = counts.find(row => row.outcome === 'unaided')!.count
const total = counts.reduce((sum, row) => sum + row.count, 0)
const unaidedRate = `${(100 * unaided / total).toFixed(1)}%`

export type HomeShowcaseFeatureId = 'writing' | 'results' | 'ai' | 'citations' | 'review' | 'checks'
type HomeDemoSource = 'figure' | 'table'

export const homeShowcaseFeatures: ReadonlyArray<{
  id: HomeShowcaseFeatureId
  label: string
  description: string
}> = [
  {
    id: 'writing',
    label: 'Writing',
    description: 'Write in a calm, structured editor where the manuscript stays central.',
  },
  {
    id: 'results',
    label: 'Results from code',
    description: 'Use Julia, R, or Python with a local terminal and project packages. DraftMatter parses outputs into manuscript figures, tables, and in-text values while keeping every result linked to its source.',
  },
  {
    id: 'ai',
    label: 'AI, on your terms',
    description: 'Connect the model or coding assistant you already use through a local, permissioned interface. Let it propose edits, create reproducible results, and find citations—or leave it disconnected. DraftMatter works either way.',
  },
  {
    id: 'citations',
    label: 'Citations',
    description: 'Search, insert, and format citations without leaving the manuscript.',
  },
  {
    id: 'review',
    label: 'Review and collaboration',
    description: 'Comment, suggest changes, and work with co-authors in the context of the paper.',
  },
  {
    id: 'checks',
    label: 'Checks and export',
    description: 'Check your manuscript, export it, or publish a preprint on Zenodo with a citable DOI.',
  },
]

function featureState(active: HomeShowcaseFeatureId, features: HomeShowcaseFeatureId) {
  return active === features ? 'is-preview-active' : 'is-preview-muted'
}

// Show the same computation that generated the retained figure and table.
function exampleCellLines(cellId: string) {
  const opening = '{#' + cellId + ' '
  const lines = exampleManuscript.split('\n')
  const start = lines.findIndex(line => line.startsWith('```') && line.includes(opening))
  const end = lines.indexOf('```', start + 1)
  if (start < 0 || end <= start) throw Error('Missing example source: ' + cellId)
  return lines.slice(start + 1, end)
}

const figureSource = exampleCellLines('cell-r-figure')
const tableSource = exampleCellLines('cell-python-table')

const homeDemoOutlineSections: Record<
  HomeShowcaseFeatureId,
  'Introduction' | 'Results' | 'Discussion' | 'References' | null
> = {
  writing: 'Introduction',
  results: 'Results',
  ai: 'Results',
  citations: 'References',
  review: 'Discussion',
  checks: null,
}

function DemoSourcePanel({
  id,
  language,
  label,
  lines,
}: {
  id: string
  language: 'Python' | 'R'
  label: string
  lines: string[]
}) {
  return (
    <div id={id} className="home-demo-source-panel">
      <div className="home-demo-source-heading">
        <span>{language === 'Python' ? 'PY' : 'R'}</span>
        <div>
          <strong>{language} source</strong>
          <small>Source saved with the manuscript · {lines.length} lines</small>
        </div>
      </div>
      <ol aria-label={`${language} source for ${label}`}>
        {lines.map((line, index) => <li key={`${index}:${line}`}><code>{line || ' '}</code></li>)}
      </ol>
    </div>
  )
}

function DemoCodePanel() {
  return (
    <div className="home-demo-code-panel" role="note" aria-label="Programming languages and manuscript output workflow">
      <div className="home-demo-code-panel-head">
        <span><Icon name="code" size={14} /></span>
        <span><small>Project tools</small><strong>Code &amp; computation</strong></span>
        <span>Local desktop workspace</span>
      </div>
      <div className="home-demo-code-panel-toolbar">
        <span><Icon name="plus" size={10} />Add values</span>
        <span><Icon name="table" size={10} />Add reproducible table</span>
        <span><Icon name="plus" size={10} />Julia packages</span>
        <span><Icon name="more" size={11} />Environments</span>
      </div>
      <div className="home-demo-code-panel-body">
        <div className="home-demo-terminal">
          <div className="home-demo-terminal-tabs" aria-label="Available terminal languages">
            <span>Python <i /></span><span>R <i /></span><span className="active">Julia <i /></span>
            <small>Reproducible session</small>
          </div>
          <div className="home-demo-terminal-output">
            <code><span>julia&gt;</span> total = sum(values(counts))</code>
            <code><span>julia&gt;</span> publish(&quot;unaided_rate&quot;, unaided_rate; unit=&quot;%&quot;, digits=1)</code>
            <strong><span>{'{{unaided_rate}}'}</span>31.4%</strong>
          </div>
          <div className="home-demo-terminal-prompt"><span>julia&gt;</span><span>Shared with document cells</span><button>Run</button></div>
        </div>
        <aside className="home-demo-environment">
          <span>Project environment</span>
          <strong>Julia environment</strong>
          <small><Icon name="check" size={10} />Project.toml &amp; Manifest.toml</small>
          <ul><li><span>Input</span><small>outcomes.csv</small></li><li><span>Dependencies</span><small>Base Julia</small></li></ul>
          <button><Icon name="plus" size={10} />Add package</button>
        </aside>
      </div>
      <div className="home-demo-code-panel-flow"><Icon name="arrowRight" size={12} /><span>Terminal output is parsed automatically into manuscript figures, tables, and in-text values.</span></div>
    </div>
  )
}

function DemoTopbar({
  activeFeature,
}: {
  activeFeature: HomeShowcaseFeatureId
}) {
  return (
    <div className="home-demo-topbar">
      <div className="home-demo-project">
        <img src={`${import.meta.env.BASE_URL}draftmatter-pencil-mark.svg`} alt="" />
        <span><strong>Inspectable manuscript</strong><small>All changes saved</small></span>
      </div>
      <div className={`home-demo-presence ${featureState(activeFeature, 'review')}`} data-preview-feature="review">
        <span aria-label="Amira is viewing">AM</span>
        <span aria-label="Jon is viewing">JL</span>
        <small>2 here</small>
      </div>
      <div className={`home-demo-check-summary ${featureState(activeFeature, 'checks')}`} data-preview-feature="checks">
        <Icon name="check" size={13} />
        <span><strong>Checks</strong><small>1 issue</small></span>
      </div>
      {activeFeature === 'ai' && (
        <div className="home-demo-ai-status is-preview-active" data-preview-feature="ai">
          <Icon name="spark" size={13} />
          <span><strong>Local AI</strong><small>Optional</small></span>
        </div>
      )}
      <span className={`home-demo-export ${featureState(activeFeature, 'checks')}`} data-preview-feature="checks">
        <Icon name="download" size={13} />Export
      </span>
    </div>
  )
}

function DemoOutline({
  current,
  label = 'Manuscript outline',
}: {
  current: 'Introduction' | 'Results' | 'Discussion' | 'References' | null
  label?: string
}) {
  return (
    <aside className="home-demo-outline" aria-label={label}>
      <span>Manuscript</span>
      <ol>
        <li><small>01</small>Abstract</li>
        <li className={current === 'Introduction' ? 'is-current' : undefined}><small>02</small>Introduction</li>
        <li><small>03</small>Methods</li>
        <li className={current === 'Results' ? 'is-current' : undefined}><small>04</small>Results</li>
        <li className={current === 'Discussion' ? 'is-current' : undefined}><small>05</small>Discussion</li>
        <li className={current === 'References' ? 'is-current' : undefined}><small>06</small>References</li>
      </ol>
    </aside>
  )
}

function DemoComment({ highlighted = false }: { highlighted?: boolean }) {
  return (
    <div className={`home-demo-comment ${highlighted ? 'is-preview-active' : ''}`} data-preview-feature="review">
      <span>1</span>
      <div><strong>Sofia Rossi</strong><small>Could we connect this result to Figure 1?</small></div>
    </div>
  )
}

function DemoArticleOpening({ showCaret = true, inspectResult = false }: { showCaret?: boolean; inspectResult?: boolean }) {
  return (
    <>
      <header className="is-preview-active" data-preview-feature="writing">
        <span>METHODS ARTICLE</span>
        <h3>{exampleTitle}</h3>
        <div className="home-demo-author-line">
          <strong>Rémi Vezy<sup>1,2</sup></strong>
          <span className="home-demo-orcid" aria-label="ORCID 0000-0002-0808-1461">
            <span aria-hidden="true">iD</span>
            0000-0002-0808-1461
          </span>
        </div>
        <ol className="home-demo-affiliations" aria-label="Author affiliations">
          <li><sup>1</sup>CIRAD, UMR AMAP, Montpellier F-34398, France</li>
          <li><sup>2</sup>AMAP, Univ Montpellier, CIRAD, CNRS, INRAE, IRD, Montpellier, France</li>
        </ol>
      </header>
      <section className="home-demo-abstract is-preview-active" data-preview-feature="writing">
        <div className="home-demo-section-heading">
          <small>01</small><h4>Abstract</h4>
        </div>
        <p>
          We illustrate how DraftMatter links a result to its calculation using counts published by Hardwicke et al. (2018).
          In their audit of {total} articles, the team reproduced all target results
          in {inspectResult ? <mark>{unaidedRate}</mark> : unaidedRate} of cases without help from the authors.
        </p>
        {inspectResult && (
          <div className="website-result-detail">
            <strong><Icon name="table" size={15} />data/outcomes.csv</strong>
            <dl>
              <div><dt>Reproduced without help</dt><dd>{unaided}</dd></div>
              <div><dt>All articles assessed</dt><dd>{total}</dd></div>
            </dl>
            <code>{unaided} ÷ {total} × 100 ≈ <mark>{unaidedRate}</mark></code>
          </div>
        )}
        <p className="home-demo-keywords"><strong>Keywords</strong> computational reproducibility · open data · peer review</p>
      </section>
      <section className="home-demo-introduction is-preview-active" data-preview-feature="writing">
        <div className="home-demo-section-heading">
          <small>02</small><h4>Introduction</h4>
        </div>
        <p>
          A scientific article can remain accessible long after its authors have lost the data behind it. When Vines and colleagues requested data from 516 studies, authors of older papers more often reported lost data or inaccessible storage media (Vines et al., 2014).
        </p>
        <p>
          Even when data survive, a reviewer may need to recover the decision behind a figure or an estimate. We revisit published counts from an audit of articles in Cognition and link each percentage to its inputs and code.
        </p>
        <p className={showCaret ? 'home-demo-writing-line' : undefined}>
          We ask how much the reported rate changes when author assistance counts toward success.{showCaret && <span aria-hidden="true" />}
        </p>
      </section>
    </>
  )
}

function DemoMethodsSection() {
  return (
    <section className="home-demo-methods">
      <div className="home-demo-section-heading">
        <small>03</small><h4>Materials and methods</h4>
      </div>
      <p>
        We transcribed three mutually exclusive article counts from the published audit{' '}
        <span className="home-demo-inline-citation">(Hardwicke et al., 2018)</span>.
      </p>
      <p>
        Of <em>N</em> articles, <em>U</em> met the independent criterion and <em>A</em> more met it with help. Set <em>h</em> to 1 to count assisted cases, or 0 to exclude them.
      </p>
      <div className="home-demo-equation" role="img" aria-label="Percentage equals one hundred times U plus h times A, divided by N">
        <span>p(h) = 100 (U + hA) / N</span>
        <small>(1)</small>
      </div>
      <p>
        The table gives the three source counts. The figure uses the same denominator for both definitions.
      </p>
    </section>
  )
}

function DemoDiscussionSection() {
  return (
    <section className="home-demo-discussion is-preview-active" data-preview-feature="review">
      <div className="home-demo-section-heading">
        <small>05</small><h4>Discussion</h4>
      </div>
      <p className="home-demo-revision">
        After assistance, all targeted outcomes were reproduced for <del>most studies</del> <ins>22 of the 35 assessed articles</ins>. This count includes the eleven articles reproduced independently.
      </p>
      <p className="home-demo-revision">
        Calling the assisted result <del>the reproducibility rate</del> <ins>the rate including author assistance</ins> makes <mark>the role of author assistance</mark><sup>1</sup> explicit. The distinction <del>changes the denominator</del> <ins>changes the numerator</ins>.
      </p>
      <p className="home-demo-revision">
        These results describe <del>psychology papers generally</del> <ins>the selected articles in this audit</ins>. <ins>Other samples may give different estimates</ins>.
      </p>
    </section>
  )
}

function DemoAiPaper() {
  return (
    <section className="home-demo-ai-paper is-preview-active" data-preview-feature="ai">
      <div className="home-demo-section-heading">
        <small>04</small><h4>Results</h4>
      </div>
      <div className="home-demo-ai-origin">
        <span><Icon name="spark" size={12} />Proposed by your assistant</span>
        <small>Nothing applied without review</small>
      </div>
      <p className="home-demo-revision">
        Analysts reproduced all target results in <del>many articles</del>{' '}
        <ins>11 of the 35 articles without author assistance</ins>.
      </p>
      <p>
        The figure uses all <span className="home-demo-computed">35 articles<small>computed</small></span> as its denominator. The proposed wording identifies which articles count as successes in the audit{' '}
        <span className="home-demo-inline-citation">(Hardwicke et al., 2018)</span>.
      </p>
      <div className="home-demo-ai-objects" aria-label="Assistant-proposed manuscript objects">
        <span><Icon name="message" size={14} /><strong>Tracked edit</strong><small>Attributed and reversible</small></span>
        <span><Icon name="image" size={14} /><strong>Figure 1</strong><small>Source and environment linked</small></span>
        <span><Icon name="book" size={14} /><strong>1 citation</strong><small>Saved to the reference bank</small></span>
      </div>
      <div className="home-demo-ai-review">
        <span><strong>3 proposed changes</strong><small>Inspect each one in the manuscript</small></span>
        <em>Review before applying</em>
      </div>
    </section>
  )
}

function DemoAiPanel() {
  return (
    <div className="home-demo-ai-panel is-preview-active" data-preview-feature="ai" role="note" aria-label="Optional local AI integration">
      <div className="home-demo-ai-panel-head">
        <span><Icon name="spark" size={15} /></span>
        <span><small>External assistant · local connection</small><strong>Bring your own model</strong></span>
        <em>You control access</em>
      </div>
      <div className="home-demo-ai-panel-body">
        <div className="home-demo-ai-clients">
          <small>Use what you already have</small>
          <div><span>Codex</span><span>Claude</span><span>Copilot</span><span>Mistral Vibe</span><span>Any MCP client</span></div>
        </div>
        <div className="home-demo-ai-request">
          <small>Requested by you</small>
          <p>“Review this result, add its reproducible figure, and find the supporting citation.”</p>
        </div>
      </div>
      <div className="home-demo-ai-guardrails">
        <span><Icon name="settings" size={12} />Off until you enable it</span>
        <span><Icon name="eye" size={12} />Changes stay reviewable</span>
        <span><Icon name="play" size={12} />Code needs your approval</span>
        <strong>DraftMatter works without AI.</strong>
      </div>
    </div>
  )
}

function DemoReferencesSection() {
  return (
    <section className="home-demo-references is-preview-active">
      <div className="home-demo-references-heading">
        <h4>References</h4>
        <span><Icon name="check" size={11} />Automatically generated</span>
      </div>
      <ol>
        <li>
          Hardwicke, T. E., et al. (2018). {auditReference.title}.{' '}
          <em>Royal Society Open Science, 5</em>(8), 180448.
        </li>
      </ol>
    </section>
  )
}

function DemoResultsPaper({
  interactive,
  figureOnly = false,
  openSource = null,
  onToggleSource,
}: {
  interactive: boolean
  figureOnly?: boolean
  openSource?: HomeDemoSource | null
  onToggleSource?: (source: HomeDemoSource) => void
}) {
  const resultTools = (source: HomeDemoSource, label: string, sourceId: string) => (
    <div className="home-demo-result-tools" aria-label={interactive ? `Reproducible ${source} controls` : undefined}>
      <span><Icon name="play" size={12} />Run result</span>
      {interactive ? (
        <button
          type="button"
          className="home-demo-source-toggle"
          aria-expanded={openSource === source}
          aria-controls={sourceId}
          aria-label={`${openSource === source ? 'Close' : 'View'} source for ${label}`}
          onClick={() => onToggleSource?.(source)}
        >
          <Icon name="code" size={12} />
          {openSource === source ? 'Close source' : 'View source'}
        </button>
      ) : (
        <span className="home-demo-source-linked"><Icon name="code" size={12} />Source linked</span>
      )}
    </div>
  )

  return (
    <section className="is-preview-active" data-preview-feature="results">
      <div className="home-demo-section-heading">
        <small>04</small><h4>Results</h4>
      </div>
      <p>
        Eleven of the 35 articles met the independent criterion. A further eleven met it after assistance, bringing the total to 22 (
        <span className="home-demo-cross-reference" aria-label={interactive ? 'Automatic reference to Figure 1' : undefined}>Figure 1</span>).
      </p>

      <figure id={interactive ? 'home-demo-figure-1' : undefined} className="home-demo-figure is-preview-active">
        <div className="home-demo-result-bar">
          <span>Reproducible figure</span>
          {resultTools('figure', 'Figure 1', 'home-demo-figure-source')}
        </div>
        {interactive && openSource === 'figure' && <DemoSourcePanel id="home-demo-figure-source" label="Figure 1" language="R" lines={figureSource} />}
        <img src={outcomeFigure} alt="Without author assistance, 11 of 35 articles (31.4%). Including assistance, 22 of 35 (62.9%)." />
        <figcaption><strong>Figure 1.</strong> Share of assessed articles for which all target outcomes could be reproduced under each definition.</figcaption>
      </figure>

      {!figureOnly && (
        <>
          <p>
            Including author assistance, the percentage rises from 31.4% to{' '}
            <span className="home-demo-computed">
              62.9%<small>computed</small>
            </span>
            . The three mutually exclusive outcomes are listed in{' '}
            <span className="home-demo-cross-reference" aria-label={interactive ? 'Automatic reference to Table 1' : undefined}>Table 1</span>.
          </p>

          <div id={interactive ? 'home-demo-table-1' : undefined} className="home-demo-table-wrap is-preview-active">
            <div className="home-demo-table-title"><strong>Table 1.</strong> Outcomes for the 35 assessed articles</div>
            <div className="home-demo-result-bar">
              <span>Reproducible table</span>
              {resultTools('table', 'Table 1', 'home-demo-table-source')}
            </div>
            {interactive && openSource === 'table' && <DemoSourcePanel id="home-demo-table-source" label="Table 1" language="Python" lines={tableSource} />}
            <table>
              <thead><tr><th>Outcome</th><th>Articles</th></tr></thead>
              <tbody>
                <tr><td>Fully reproduced without author assistance</td><td>11</td></tr>
                <tr><td>Fully reproduced only after author assistance</td><td>11</td></tr>
                <tr><td>At least one target outcome still unresolved</td><td>13</td></tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}

function DemoFullPaper({ inspectResult }: { inspectResult: boolean }) {
  return (
    <div className="home-demo-full-paper">
      <DemoArticleOpening showCaret={false} inspectResult={inspectResult} />
      <DemoMethodsSection />
      <DemoResultsPaper interactive={false} />
      <DemoDiscussionSection />
      <DemoReferencesSection />
    </div>
  )
}

export function HomeHeroPreview() {
  const paper = useRef<HTMLElement | null>(null)
  const [showScrollCue, setShowScrollCue] = useState(true)
  const [inspectResult, setInspectResult] = useState(false)
  const readingPosition = useRef(0)

  useLayoutEffect(() => {
    const preview = paper.current
    if (!preview) return
    if (!inspectResult) {
      preview.scrollTop = readingPosition.current
      return
    }
    const abstract = preview.querySelector('.home-demo-abstract')
    if (!abstract) return
    preview.scrollTop += abstract.getBoundingClientRect().top - preview.getBoundingClientRect().top
    preview.closest('.home-hero-preview')?.scrollIntoView({ block: 'nearest' })
  }, [inspectResult])

  useEffect(() => {
    const preview = paper.current
    if (!preview) return
    if (preview.scrollHeight <= preview.clientHeight) {
      setShowScrollCue(false)
      return
    }

    let dismissed = false
    const dismissCue = () => {
      if (dismissed || preview.scrollTop <= 0) return
      dismissed = true
      setShowScrollCue(false)
    }

    preview.addEventListener('scroll', dismissCue, { passive: true })

    return () => {
      preview.removeEventListener('scroll', dismissCue)
    }
  }, [])

  return (
    <div className="home-hero-preview" role="group" aria-label="Rendered complete example paper">
      <div className="website-paper-toolbar">
        <span><Icon name="document" size={16} />Example paper</span>
        <button type="button" aria-expanded={inspectResult} onClick={() => {
          if (!inspectResult) readingPosition.current = paper.current?.scrollTop ?? 0
          setInspectResult(!inspectResult)
        }}>
          <Icon name={inspectResult ? 'close' : 'code'} size={16} />
          {inspectResult ? 'Close calculation' : 'Inspect a result'}
        </button>
      </div>
      <article
        ref={paper}
        className="home-hero-product-preview home-demo-paper home-hero-manuscript-scroll"
        data-active-feature="complete-paper"
        role="region"
        aria-label="Scrollable rendered example paper"
        tabIndex={0}
      >
        <div className="home-demo-paper-view" data-document-view="complete-paper">
          <DemoFullPaper inspectResult={inspectResult} />
        </div>
      </article>
      {showScrollCue && (
        <span className="home-hero-scroll-cue" aria-hidden="true">
          Scroll the paper
          <Icon name="chevronDown" size={12} />
        </span>
      )}
    </div>
  )
}

export function HomeShowcase() {
  const [activeFeature, setActiveFeature] = useState<HomeShowcaseFeatureId>('writing')
  const [openSource, setOpenSource] = useState<HomeDemoSource | null>(null)
  const [citationDetailsOpen, setCitationDetailsOpen] = useState(false)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const swipe = useRef<{ x: number; y: number; pointerId: number } | null>(null)
  const selected = homeShowcaseFeatures.find((feature) => feature.id === activeFeature) ?? homeShowcaseFeatures[0]
  const activeIndex = homeShowcaseFeatures.findIndex((feature) => feature.id === activeFeature)
  const previous = homeShowcaseFeatures[(activeIndex - 1 + homeShowcaseFeatures.length) % homeShowcaseFeatures.length]
  const next = homeShowcaseFeatures[(activeIndex + 1) % homeShowcaseFeatures.length]
  const outlineSection = homeDemoOutlineSections[activeFeature]

  useEffect(() => {
    if (activeFeature !== 'results') setOpenSource(null)
    if (activeFeature !== 'citations') setCitationDetailsOpen(false)
    const tab = tabs.current[activeIndex]
    const list = tab?.parentElement
    if (tab && list && list.scrollWidth > list.clientWidth) {
      const tabBounds = tab.getBoundingClientRect()
      const listBounds = list.getBoundingClientRect()
      if (tabBounds.left < listBounds.left) list.scrollLeft -= listBounds.left - tabBounds.left
      else if (tabBounds.right > listBounds.right) list.scrollLeft += tabBounds.right - listBounds.right
    }
  }, [activeFeature, activeIndex])

  const moveFeature = (offset: number) => {
    setActiveFeature((feature) => {
      const current = homeShowcaseFeatures.findIndex(({ id }) => id === feature)
      const target = (current + offset + homeShowcaseFeatures.length) % homeShowcaseFeatures.length
      return homeShowcaseFeatures[target].id
    })
  }

  const onSwipeStart = (event: PointerEvent<HTMLDivElement>) => {
    swipe.current = null
    if (event.pointerType !== 'touch' || event.isPrimary === false) return
    if ((event.target as Element).closest('button, a, input, select, textarea, [contenteditable], code, pre')) return
    swipe.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId }
  }

  const onSwipeEnd = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipe.current
    swipe.current = null
    if (!start || event.pointerId !== start.pointerId || window.getSelection()?.toString()) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.5) moveFeature(dx < 0 ? 1 : -1)
  }

  const selectTab = (index: number, focus = false) => {
    const next = homeShowcaseFeatures[index]
    if (!next) return
    setActiveFeature(next.id)
    if (focus) tabs.current[index]?.focus()
  }

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % homeShowcaseFeatures.length
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + homeShowcaseFeatures.length) % homeShowcaseFeatures.length
    if (event.key === 'Home') nextIndex = 0
    if (event.key === 'End') nextIndex = homeShowcaseFeatures.length - 1
    if (nextIndex === undefined) return
    event.preventDefault()
    selectTab(nextIndex, true)
  }

  return (
    <section id="home-showcase" className="home-showcase" aria-labelledby="home-showcase-title">
      <div className="home-section-intro home-showcase-intro">
        <span className="home-kicker">A guided product preview</span>
        <h2 id="home-showcase-title">Stay in the flow</h2>
        <p>Write, compute, cite, and review—and optionally connect the AI assistant you choose—in one focused workspace.</p>
      </div>

      <div className="home-showcase-layout">
        <div className="home-showcase-guide">
          <p className="home-showcase-hint">Explore the features using the arrows or choose one here.</p>
          <div className="home-showcase-tabs" role="tablist" aria-label="DraftMatter workspace features">
            {homeShowcaseFeatures.map((feature, index) => (
              <button
                ref={(element) => { tabs.current[index] = element }}
                key={feature.id}
                id={`home-showcase-tab-${feature.id}`}
                type="button"
                role="tab"
                aria-selected={activeFeature === feature.id}
                aria-controls="home-showcase-panel"
                tabIndex={activeFeature === feature.id ? 0 : -1}
                onClick={() => selectTab(index)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                <strong>{feature.label}</strong>
                <Icon name="arrowRight" size={15} />
              </button>
            ))}
          </div>
          <div
            id="home-showcase-panel"
            className="home-showcase-description"
            role="tabpanel"
            aria-labelledby={`home-showcase-tab-${activeFeature}`}
            tabIndex={0}
          >
            <strong>{selected.label}</strong>
            <p>{selected.description}</p>
            {activeFeature === 'results' && (
              <div className="home-showcase-action">
                <span className="home-showcase-action-icon"><Icon name="code" size={15} /></span>
                <span>
                  <small>Try it in the preview</small>
                  <strong>Click “View source” on the figure or table.</strong>
                </span>
                <Icon name="arrowRight" size={16} />
              </div>
            )}
            {activeFeature === 'citations' && (
              <span className="home-showcase-tip">
                <Icon name="book" size={13} />
                Hover over or focus the citation to inspect its reference. The References section updates automatically.
              </span>
            )}
          </div>
        </div>

        <div className="home-showcase-carousel" role="region" aria-roledescription="carousel" aria-label="DraftMatter feature carousel">
          <div className="home-showcase-controls" aria-label="Feature navigation">
            <button type="button" className="home-showcase-previous" aria-label="Previous feature" aria-controls="home-showcase-slide" onClick={() => moveFeature(-1)}>
              <Icon name="arrowRight" size={18} />
              <span><small>Previous</small><strong>{previous.label}</strong></span>
            </button>
            <span className="home-showcase-position" role="status" aria-live="polite" aria-atomic="true">
              <strong>{activeIndex + 1} / {homeShowcaseFeatures.length}</strong>
              <small>{selected.label}</small>
            </span>
            <button type="button" className="home-showcase-next" aria-label="Next feature" aria-controls="home-showcase-slide" onClick={() => moveFeature(1)}>
              <span><small>Next</small><strong>{next.label}</strong></span>
              <Icon name="arrowRight" size={18} />
            </button>
          </div>
        <div
          className="home-workspace-demo"
          data-active-feature={activeFeature}
          aria-label="DraftMatter workspace product demonstration"
          onPointerDown={onSwipeStart}
          onPointerUp={onSwipeEnd}
          onPointerCancel={() => { swipe.current = null }}
        >
          <div key={activeFeature} id="home-showcase-slide" className="home-showcase-slide" role="group" aria-roledescription="slide" aria-label={`${activeIndex + 1} of ${homeShowcaseFeatures.length}: ${selected.label}`}>
          <div className="home-demo-label">
            <Icon name="eye" size={13} />
            Guided preview
          </div>
          <DemoTopbar activeFeature={activeFeature} />

          <div className="home-demo-body">
            <DemoOutline current={outlineSection} />

            <article className="home-demo-paper" aria-label="Example manuscript preview">
              <div key={activeFeature} className="home-demo-paper-view" data-document-view={activeFeature}>
                {activeFeature === 'writing' && <DemoArticleOpening />}

                {activeFeature === 'results' && (
                  <DemoResultsPaper
                    interactive
                    openSource={openSource}
                    onToggleSource={(source) => setOpenSource((current) => current === source ? null : source)}
                  />
                )}

                {activeFeature === 'ai' && <DemoAiPaper />}

                {activeFeature === 'citations' && (
                  <div className="is-preview-active" data-preview-feature="citations">
                    <section>
                      <div className="home-demo-section-heading">
                        <small>04</small><h4>Results</h4>
                      </div>
                      <p>
                        The 35 assessed articles had data judged reusable in principle{' '}
                        <span
                          className="home-demo-citation-wrap"
                          onMouseEnter={() => setCitationDetailsOpen(true)}
                          onMouseLeave={() => setCitationDetailsOpen(false)}
                        >
                          <button
                            type="button"
                            className="home-demo-citation is-preview-active"
                            aria-label="Reference details for Hardwicke et al., 2018"
                            aria-expanded={citationDetailsOpen}
                            aria-controls="home-demo-citation-details"
                            onFocus={() => setCitationDetailsOpen(true)}
                            onBlur={() => setCitationDetailsOpen(false)}
                            onClick={() => setCitationDetailsOpen(true)}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') setCitationDetailsOpen(false)
                            }}
                          >
                            (Hardwicke et al., 2018)
                          </button>
                          {citationDetailsOpen && (
                            <span id="home-demo-citation-details" className="home-demo-citation-card" role="tooltip">
                              <span className="home-demo-citation-card-head">
                                <span>B</span>
                                <span><small>Project bibliography</small><strong>Hardwicke et al., 2018</strong></span>
                              </span>
                              <strong>{auditReference.title}</strong>
                              <span className="home-demo-citation-authors">Tom E. Hardwicke and colleagues</span>
                              <span className="home-demo-citation-metadata">
                                <span><span>Published</span><span>2018 · Royal Society Open Science</span></span>
                                <span><span>Citekey</span><span><code>@hardwicke2018</code></span></span>
                              </span>
                            </span>
                          )}
                        </span>.
                      </p>
                    </section>

                    <div className="home-demo-document-jump" aria-label="The manuscript continues to the References section">
                      <span aria-hidden="true" />
                      <span className="home-demo-document-ellipsis" aria-hidden="true">•••</span>
                      <span aria-hidden="true" />
                    </div>

                    <DemoReferencesSection />
                  </div>
                )}

                {activeFeature === 'review' && <DemoDiscussionSection />}

                {activeFeature === 'checks' && (
                  <section className="home-demo-preflight is-preview-active" data-preview-feature="checks">
                    <span className="home-demo-preflight-kicker"><Icon name="check" size={13} />Whole-manuscript review</span>
                    <h3>Ready to export, with one item to review</h3>
                    <p>DraftMatter checks the manuscript, bibliography, computed outputs, and export settings together before a file is created. To publish a preprint, connect Zenodo, choose the project files to share, and use the DOI from the published record.</p>
                    <div className="home-demo-preflight-summary">
                      <div><strong>3</strong><small>code cells</small></div>
                      <div><strong>{references.length}</strong><small>references</small></div>
                      <div><strong>2</strong><small>in-text values</small></div>
                    </div>
                    <ul>
                      <li><Icon name="check" size={13} /><span><strong>Citations</strong><small>Formatted and included in References</small></span><em>Ready</em></li>
                      <li><Icon name="check" size={13} /><span><strong>Computation</strong><small>Figure and table outputs are current</small></span><em>Ready</em></li>
                      <li className="has-warning"><Icon name="info" size={13} /><span><strong>Export</strong><small>Add a running title for the journal template</small></span><em>Review</em></li>
                    </ul>
                    <div className="home-demo-preflight-formats"><span>PDF</span><span>Word</span><span>HTML</span></div>
                  </section>
                )}
              </div>
            </article>

            <aside className="home-demo-side" aria-label="Review and project status">
              <DemoComment highlighted={activeFeature === 'review'} />
              <div className={`home-demo-checks ${featureState(activeFeature, 'checks')}`} data-preview-feature="checks">
                <div><Icon name="check" size={14} /><strong>Project checks</strong></div>
                <ul>
                  <li><span />Citations <small>Ready</small></li>
                  <li><span />Computation <small>Current</small></li>
                  <li className="has-warning"><span />Export <small>1 issue</small></li>
                </ul>
                <span className="home-demo-check-action">Review before export</span>
              </div>
            </aside>
          </div>
          {activeFeature === 'results' && <DemoCodePanel />}
          {activeFeature === 'ai' && <DemoAiPanel />}
          </div>
        </div>
      </div>
      </div>
    </section>
  )
}

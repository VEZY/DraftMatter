import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PreprintPreview } from './PreprintPreview'
import { PublicationFileSelection } from './ZenodoSandboxDialog'
import { Icon } from './Icon'
import { describePublicationFiles } from './zenodoProjectFiles'
import './exampleTour.css'

export type TourPanel = 'insert' | 'find' | 'files' | 'copy' | 'setup' | 'blocks' | 'source' | 'result' | 'focus' | 'history' | 'preview' | 'changes' | 'table-edit' | 'table-source' | 'table-reference' | 'export' | 'tracking' | 'suggestion'

const steps: ReadonlyArray<{
  title: string
  detail: string
  demoDetail?: string
  target: string
  panel?: TourPanel
  desktopOnly?: boolean
}> = [
  {
    title: 'Explore this paper',
    detail: 'Explore writing, citations, figures, tables, equations, and review in one manuscript. Code is optional; you can write a complete paper without running it.',
    demoDetail: 'Follow a result from the abstract back to its data and code. Use the chapter menu to jump straight to review, calculations or publication.',
    target: '.structured-manuscript',
  },
  {
    title: 'Find any tool in seconds',
    detail: 'Press ⌘P (Ctrl+P on Windows and Linux) to open the command palette and jump straight to tools and actions without breaking your writing flow.',
    target: '.command-button',
  },
  {
    title: 'Write a section',
    detail: 'Open Outline and choose Add section. Give it a heading, then click below it and type a paragraph. DraftMatter saves your text as Markdown: a second-level heading is written as “## Methods”.',
    target: '[aria-label="Outline"]',
  },
  {
    title: 'Add an author',
    detail: 'Click the author count above the title to edit the author list. Add a name and affiliation, and an ORCID if available. The list determines how authors appear on the paper.',
    target: '.publication-authors-trigger',
  },
  {
    title: 'Add a citation',
    detail: 'Place the cursor in the manuscript and choose Cite, or press ⌘⇧C on Mac (Ctrl+Shift+C on Windows or Linux). Search your project references or your local Zotero library, select a reference, and insert it.',
    demoDetail: 'Place the cursor in the manuscript and choose Cite, or press ⌘⇧C on Mac (Ctrl+Shift+C on Windows or Linux). Search the example’s references and insert a citation.',
    target: '.toolbar-cite-button',
  },
  {
    title: 'Find Insert in the writing tools',
    detail: 'Insert is beside Cite. Choose Next to open its menu.',
    target: '.toolbar-insert-button',
  },
  {
    title: 'Add figures, tables, and equations',
    detail: 'Choose Insert → Figure for an image and caption, Table for editable rows and columns, or Equation for math. Use Cross-reference to refer to the object in a sentence.',
    panel: 'insert', target: '.toolbar-insert-menu',
  },
  {
    title: 'Find your project files',
    detail: 'Choose Files on the left to browse your project folders. Select a file to open a manuscript, insert an image, or download a copy. Sharing and transfers are available below the file tree.',
    demoDetail: 'Choose Files, open the data folder, then select outcomes.csv. Its three rows contain the article counts used for both percentages in the abstract.',
    panel: 'files', target: '#project-navigation-panel',
  },
  {
    title: 'Find text in the manuscript',
    detail: 'Press ⌘F on Mac or Ctrl+F on Windows or Linux. Move between matches with the arrows. Expand the search box to replace text, or narrow a search by case, whole word, or regular expression.',
    panel: 'find', target: '.manuscript-find',
  },
  {
    title: 'Find focus mode',
    detail: 'Use this button in the left sidebar to give the manuscript more room. Choose Next to enter focus mode.',
    target: '[aria-label="Enter focus mode"]',
  },
  {
    title: 'Write in focus mode',
    detail: 'The side panels are hidden so you can concentrate on the paper.',
    panel: 'focus', target: '.structured-manuscript',
  },
  {
    title: 'Leave focus mode',
    detail: 'Use Leave focus or press Escape to bring the tools back. Choose Next to return to the editor and explore review.',
    panel: 'focus', target: '[aria-label="Leave focus mode"]',
  },
  {
    title: 'Review changes and comments',
    detail: 'Open Review and turn on Track changes, then edit a sentence to suggest a revision. Use the check mark to accept or the cross to reject and move to the next suggestion. To ask a question, select the relevant text and choose Add comment.',
    demoDetail: 'In Methods, open the comment beside Equation 1 about the denominator of 35. In Results, review the suggested wording about author assistance. Accept it with the check mark or reject it with the cross. Turn on Track changes to propose your own wording, or select a phrase and choose Add comment.',
    target: '.review-controls',
  },
  {
    title: 'Turn on Track changes',
    detail: 'Open Review and use this switch before editing. New wording becomes a suggestion that a co-author can accept or reject.',
    panel: 'tracking', target: '.review-track-toggle',
  },
  {
    title: 'Read a suggested edit',
    detail: 'In Results, the scientific editor suggested clarifying whose assistance was needed. Compare the crossed-out wording with its proposed replacement.',
    panel: 'suggestion', target: '.structured-manuscript-editor .dm-review-proposal',
  },
  {
    title: 'Accept or reject a suggestion',
    detail: 'The first click on either button highlights the next suggestion from your cursor. Once it is highlighted, click the green check to accept or the red cross to reject. The focus then moves to the next suggestion.',
    target: '.sequential-review-actions',
  },
  {
    title: 'Find manuscript history',
    detail: 'History is in the left sidebar. Choose Next to open the saved versions of this manuscript.',
    target: '[aria-label="History"]',
  },
  {
    title: 'Revisit an earlier version',
    detail: 'Open History to preview and compare manuscript versions. Choose Save version to keep a milestone. For a local project, the optional Git panel also lets you commit changes across project files.',
    panel: 'history', target: '.recovery-current-version',
  },
  {
    title: 'Preview an earlier draft',
    detail: 'This example version uses a shorter opening sentence in the abstract. Preview shows how the manuscript read at that point.',
    panel: 'preview', target: '.recovery-preview-content[role="tabpanel"]',
  },
  {
    title: 'Compare the two versions',
    detail: 'Changes compares the saved version with the current manuscript. You can inspect the wording without restoring either version.',
    panel: 'changes', target: '.recovery-preview-content[role="tabpanel"]',
  },
  {
    title: 'Open Code & computation',
    detail: 'This button brings the project’s calculations together. Choose Next to look inside.',
    target: '.topbar-code-workspace',
  },
  {
    title: 'Make a local project copy',
    detail: 'To run code, open a local project copy in DraftMatter Desktop. In Code & computation, trust the project after reviewing its code. Choose Check beside R, Python, or Julia, then expand that language to select its environment.',
    demoDetail: 'Open the bundled example in DraftMatter Desktop and choose its folder. The copy includes the manuscript, references, data, and saved results. Check your language environment there before running code.',
    panel: 'copy', target: '.execution-browser-steps, .code-workspace-scroll',
  },
  {
    title: 'Reuse code with a setup cell',
    detail: 'In Code & computation, choose Add shared setup for the language you use. Put imports, helper functions, or data loading here. This optional cell runs first in a fresh session for that language and stays outside the manuscript.',
    panel: 'setup', target: '.tour-setup-note',
  },
  {
    title: 'Insert a reproducible result',
    detail: 'Under Insert → Reproducibility, choose Computed value for a number in a sentence, or Reproducible figure or Reproducible table for a displayed result. Select a language and run the cell in your desktop project to save its output.',
    panel: 'insert', target: '.toolbar-insert-menu',
    desktopOnly: true,
  },
  {
    title: 'Find the manuscript code blocks',
    detail: 'The Python cell builds the results table from outcomes.csv. Select View source to inspect it here, or choose Next.',
    panel: 'blocks', target: '.execution-cell-row[data-cell-id="cell-python-table"]',
  },
  {
    title: 'Inspect the Python source',
    detail: 'Here is the calculation behind the table. Follow it back to the manuscript on the next step.',
    panel: 'source', target: '.execution-cell-row[data-cell-id="cell-python-table"] .managed-code-source',
  },
  {
    title: 'Find the same table in the paper',
    detail: 'This table is the saved output of the Python cell you just inspected. Its source is also available here in the paper.',
    panel: 'result', target: '.structured-manuscript-editor [data-output-kind="table"][data-cell-id="cell-python-table"]',
  },
  {
    title: 'Edit the table details',
    detail: 'The caption tells readers what the table shows. The cross-reference label gives it a stable name, so references keep pointing here if its number changes.',
    panel: 'table-edit', target: '.structured-output-editor:not([hidden])',
  },
  {
    title: 'Open the code from the table',
    detail: 'Read the Python calculation directly beside its output. In a trusted local project you can edit the source and rerun it.',
    panel: 'table-source', target: '.semantic-object-provenance[open]',
  },
  {
    title: 'Reference the table',
    detail: 'Insert in text places a reference in the manuscript. Copy reference copies its portable label. Find in text jumps to places that already cite the table.',
    panel: 'table-reference', target: '.object-reference-menu',
  },
  {
    title: 'Sync online',
    detail: 'On desktop, choose Sync online to edit your draft on other devices. It stays private by default. You can invite collaborators later.',
    target: '.collaboration-toggle',
  },
  {
    title: 'Create an invitation',
    detail: 'Open Invite collaborators, enter a colleague’s email, and choose a role. The invitation grants access to the workspace’s current and future papers. Try it with this fictional co-author.',
    target: '.tour-invitation',
  },
  {
    title: 'Export your manuscript',
    detail: 'Choose Export → PDF for a print-ready copy or Word document for an editable file. Choose Journal submission to check the manuscript and prepare the files for upload to the journal.',
    panel: 'export', target: '.export-menu',
  },
  {
    title: 'Connect to Zenodo',
    detail: 'Choose Publish to Zenodo in Export. On your first deposit, connect your Zenodo account and authorize DraftMatter to deposit on your behalf. Later deposits reuse this connection.',
    target: '.tour-zenodo-connect',
  },
  {
    title: 'Choose the files to publish',
    detail: 'Zenodo publishes the HTML and PDF with a DOI. Choose the files readers can download to rerun the analysis.',
    target: '.tour-publication-files',
  },
]

const chapters = [
  { title: 'Write', start: 0 },
  { title: 'Review', start: steps.findIndex(step => step.target === '.review-controls') },
  { title: 'Compute', start: steps.findIndex(step => step.target === '.topbar-code-workspace') },
  { title: 'Publish', start: steps.findIndex(step => step.target === '.collaboration-toggle') },
]

export function ExampleTour({ onClose, browserDemo = false, projectFiles = [], manuscript = '', renderPublication, onPanel }: { onClose: () => void; browserDemo?: boolean; projectFiles?: { path: string; content: string }[]; manuscript?: string; renderPublication?: () => Promise<string>; onPanel?: (panel?: TourPanel) => void }) {
  const [index, setIndex] = useState(0)
  const step = steps[index]
  const [minimized, setMinimized] = useState(false)
  const card = useRef<HTMLElement>(null)
  const chapter = chapters.filter(item => item.start <= index).at(-1)!
  const practice = step.target.startsWith('.tour-')
  const writingTools = index === 0 || minimized || step.target.startsWith('.toolbar-')
  useLayoutEffect(() => {
    const element = card.current
    const shell = element?.closest<HTMLElement>('.app-shell')
    if (!element || !shell) return
    const measure = () => shell.style.setProperty('--tour-inset', (element.offsetHeight + 20) + 'px')
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(element)
    return () => { observer?.disconnect(); shell.style.removeProperty('--tour-inset') }
  }, [])

  useLayoutEffect(() => {
    const copy = card.current?.querySelector('.example-tour-copy')
    if (copy) copy.scrollTop = 0
  }, [step])

  const [email, setEmail] = useState('camille@example.org')
  const [role, setRole] = useState('Editor')
  const [invited, setInvited] = useState(false)
  const showFiles = step.target === '.tour-publication-files'
  const choices = useMemo(() => {
    if (!showFiles) return []
    const encoder = new TextEncoder()
    const files = [...projectFiles, { path: 'paper.qmd', content: manuscript }]
    return describePublicationFiles(new Map(files.map(({ path, content }) =>
      [path, { size: encoder.encode(content).byteLength, read: async () => content }])), 'paper.qmd', manuscript)
  }, [showFiles, projectFiles, manuscript])
  const [excluded, setExcluded] = useState(new Set<string>())
  const panelRef = useRef(onPanel)
  panelRef.current = onPanel
  useEffect(() => {
    panelRef.current?.(step.panel)

  }, [step])
  useEffect(() => () => panelRef.current?.(), [])

  useEffect(() => {
    if (step.panel === 'suggestion') {
      // ProseMirror owns the inline decorations. Highlight their geometry without modifying editor DOM.
      const indicator = document.createElement('span')
      indicator.className = 'example-tour-target tour-inline-highlight'
      indicator.setAttribute('aria-hidden', 'true')
      document.body.append(indicator)
      let previous: Element | null = null
      const position = () => {
        const node = document.querySelector(step.target)
        if (!node) { indicator.hidden = true; return }
        if (previous !== node) { previous = node; node.scrollIntoView({block:'center'}) }
        const rect = node.getBoundingClientRect()
        indicator.hidden = false
        Object.assign(indicator.style, {left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px'})
      }
      position()
      const observer = new MutationObserver(position)
      observer.observe(document.querySelector('.structured-manuscript') ?? document.body, {subtree:true, childList:true})
      window.addEventListener('scroll', position, true)
      window.addEventListener('resize', position)
      return () => { observer.disconnect(); window.removeEventListener('scroll', position, true); window.removeEventListener('resize', position); indicator.remove() }
    }
    let highlighted: HTMLElement | null = null
    const highlight = () => {
      const target = document.querySelector<HTMLElement>(step.target)
      if (!target || (target === highlighted && target.classList.contains('example-tour-target'))) return
      highlighted?.classList.remove('example-tour-target')
      highlighted = target
      target.classList.add('example-tour-target')
      if (!card.current?.contains(target)) {
        const center = ['result', 'table-edit', 'table-source', 'blocks', 'source'].includes(step.panel ?? '')
        target.scrollIntoView?.({ block: center ? 'center' : 'nearest', inline: 'nearest' })
      }
    }
    highlight()
    const observer = new MutationObserver(highlight)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
    return () => { observer.disconnect(); highlighted?.classList.remove('example-tour-target') }
  }, [step, minimized])

  return (
    <aside ref={card} data-practice={practice} data-tools={writingTools} data-minimized={minimized}
      data-step={step.panel} className={'example-tour' + (['source', 'blocks', 'setup', 'copy'].includes(step.panel ?? '') ? ' beside-code' : '')} aria-labelledby="example-tour-title" aria-live="polite">
      <header>
        <span><Icon name="spark" size={14} />Guided tour · {index + 1} of {steps.length}</span>
        <div className="tour-controls">
          <select aria-label="Tour chapter" value={chapter.start} onChange={event => {
            setIndex(Number(event.target.value))
            setMinimized(false)
          }}>
            {chapters.map(item => <option key={item.start} value={item.start}>{item.title}</option>)}
          </select>
          <button type="button" aria-expanded={!minimized} aria-label={minimized ? 'Expand tour' : 'Minimize tour'} onClick={() => setMinimized(value => !value)}><Icon name="chevronDown" size={16} /></button>
          <button onClick={onClose} aria-label="Skip guided tour"><Icon name="close" size={15} /></button>
        </div>
      </header>
      <div className="example-tour-progress" aria-hidden="true">
        {steps.map((item, stepIndex) => <span className={stepIndex <= index ? 'current' : ''} key={item.title} />)}
      </div>
      <div className="example-tour-copy">
        <h2 id="example-tour-title">{step.title}</h2>
        {step.desktopOnly && <span className="example-tour-desktop"><Icon name="folder" size={12} />Desktop only</span>}
        <p>{browserDemo ? step.demoDetail ?? step.detail : step.detail}</p>
        {step.target === '.tour-invitation' && <form className="tour-invitation tour-practice" onSubmit={event => {event.preventDefault(); setInvited(true)}}>
          <small>Practice invitation · visible only here</small>
          <label>Email <input type="email" required value={email} onChange={event => {setEmail(event.target.value); setInvited(false)}} /></label>
          <label>Role <select value={role} onChange={event => {setRole(event.target.value); setInvited(false)}}><option>Editor</option><option>Commenter</option><option>Viewer</option></select></label>
          {invited ? <small role="status">Invitation preview for {email} ({role}). In a shared project, copy the invitation link and send it to your colleague.</small> : <button>Create example invitation</button>}
        </form>}
        {step.target === '.tour-zenodo-connect' && <div className="tour-zenodo-connect tour-practice"><small>Practice deposit</small><button onClick={() => setIndex(index + 1)}>Simulate Zenodo authorization</button></div>}
        {step.target === '.tour-publication-files' && <div className="tour-publication-files tour-practice"><small>Practice deposit · no files are uploaded</small>
          <PublicationFileSelection practice files={choices} excluded={excluded} setExcluded={setExcluded} busy={false} />
          {renderPublication && <PreprintPreview renderPublication={renderPublication} version={1} mode="practice" />}
        </div>}
      </div>
      <footer>
        <button className="example-tour-skip" onClick={onClose}>Skip tour</button>
        <span>
          {index > 0 && <button onClick={() => setIndex((current) => current - 1)}>Back</button>}
          <button className="primary-button" onClick={() => index === steps.length - 1 ? onClose() : setIndex((current) => current + 1)}>
            {index === steps.length - 1 ? 'Finish' : 'Next'}
            {index < steps.length - 1 && <Icon name="arrowRight" size={14} />}
          </button>
        </span>
      </footer>
    </aside>
  )
}

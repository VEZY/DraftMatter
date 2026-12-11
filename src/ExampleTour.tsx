import { useEffect, useState } from 'react'
import { Icon } from './Icon'
import './exampleTour.css'

const steps: ReadonlyArray<{
  title: string
  detail: string
  demoDetail?: string
  target: string
  desktopOnly?: boolean
}> = [
  {
    title: 'Explore this paper',
    detail: 'Explore writing, citations, figures, tables, equations, and review in one manuscript. Code is optional; you can write a complete paper without running it.',
    demoDetail: 'Why do the two percentages in the abstract differ? Click either number to inspect its calculation. The results table and figure show what changed when the original authors helped.',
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
    title: 'Add figures, tables, and equations',
    detail: 'Choose Insert → Figure for an image and caption, Table for editable rows and columns, or Equation for math. Use Cross-reference to refer to the object in a sentence.',
    target: '[aria-label="Insert"]',
  },
  {
    title: 'Find your project files',
    detail: 'Choose Files on the left to browse your project folders. Select a file to open a manuscript, insert an image, or download a copy. Sharing and transfers are available below the file tree.',
    demoDetail: 'Choose Files, open the data folder, then select outcomes.csv. Its three rows contain the article counts used for both percentages in the abstract.',
    target: '[aria-label="Files"]',
  },
  {
    title: 'Find text in the manuscript',
    detail: 'Press ⌘F on Mac or Ctrl+F on Windows or Linux. Move between matches with the arrows. Expand the search box to replace text, or narrow a search by case, whole word, or regular expression.',
    target: '[aria-label="Find in document"]',
  },
  {
    title: 'Write in focus mode',
    detail: 'Choose Focus mode in the left sidebar to hide the surrounding panels. Press Escape or choose Leave focus to bring the tools back.',
    target: '[aria-label="Enter focus mode"]',
  },
  {
    title: 'Review changes and comments',
    detail: 'Open Review and turn on Track changes, then edit a sentence to suggest a revision. Use the check mark to accept or the cross to reject and move to the next suggestion. To ask a question, select the relevant text and choose Add comment.',
    demoDetail: 'In Methods, open the comment beside Equation 1 about the denominator of 35. In Results, review the suggested wording about author assistance. Accept it with the check mark or reject it with the cross. Turn on Track changes to propose your own wording, or select a phrase and choose Add comment.',
    target: '.review-controls',
  },
  {
    title: 'Revisit an earlier version',
    detail: 'Open History to preview and compare manuscript versions. Choose Save version to keep a milestone. For a local project, the optional Git panel also lets you commit changes across project files.',
    target: '[aria-label="History"]',
  },
  {
    title: 'Set up a language',
    detail: 'To run code, open a local project copy in DraftMatter Desktop. In Code & computation, trust the project after reviewing its code. Choose Check beside R, Python, or Julia, then expand that language to select its environment.',
    target: '.topbar-code-workspace',
    desktopOnly: true,
  },
  {
    title: 'Reuse code with a setup cell',
    detail: 'In Code & computation, choose Add shared setup for the language you use. Put imports, helper functions, or data loading here. This optional cell runs first in a fresh session for that language and stays outside the manuscript.',
    target: '.topbar-code-workspace',
    desktopOnly: true,
  },
  {
    title: 'Insert a reproducible result',
    detail: 'Under Insert → Reproducibility, choose Computed value for a number in a sentence, or Reproducible figure or Reproducible table for a displayed result. Select a language and run the cell in your desktop project to save its output.',
    target: '[aria-label="Insert"]',
    desktopOnly: true,
  },
  {
    title: 'Edit and rerun a calculation',
    detail: 'Click a computed value to see its source, or choose Edit on a generated figure or table. Change the code in your desktop project and run it again. Use Run all cells to refresh results from fresh sessions.',
    target: '.topbar-code-workspace',
    desktopOnly: true,
  },
  {
    title: 'Invite a collaborator',
    detail: 'With an activated account, open a shared paper, or choose Start collaboration on a local project. As owner, open collaboration, enter your colleague’s email, choose their role, and create an invitation. Copy the link and send it to them so they can sign in and open the paper.',
    demoDetail: 'This example is private to your tab. To write together, sign in with an activated account and open a shared paper, or use Start collaboration on a desktop project. As owner, choose an email and role, create an invitation, and send the link to your co-author.',
    target: '.collaboration-toggle',
  },
  {
    title: 'Export your manuscript',
    detail: 'Choose Export → PDF for a print-ready copy or Word document for an editable file. Choose Journal submission to check the manuscript and prepare the files for upload to the journal.',
    target: '[aria-label="Export"]',
  },
]

export function ExampleTour({ onClose, browserDemo = false }: { onClose: () => void; browserDemo?: boolean }) {
  const [index, setIndex] = useState(0)
  const step = steps[index]

  useEffect(() => {
    const target = document.querySelector<HTMLElement>(step.target)
    if (!target) return
    target.classList.add('example-tour-target')
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    return () => target.classList.remove('example-tour-target')
  }, [step])

  return (
    <aside className="example-tour" aria-labelledby="example-tour-title" aria-live="polite">
      <header>
        <span><Icon name="spark" size={14} />Guided tour · {index + 1} of {steps.length}</span>
        <button onClick={onClose} aria-label="Skip guided tour"><Icon name="close" size={15} /></button>
      </header>
      <div className="example-tour-progress" aria-hidden="true">
        {steps.map((item, stepIndex) => <span className={stepIndex <= index ? 'current' : ''} key={item.title} />)}
      </div>
      <div className="example-tour-copy">
        <h2 id="example-tour-title">{step.title}</h2>
        {step.desktopOnly && <span className="example-tour-desktop"><Icon name="folder" size={12} />Desktop only</span>}
        <p>{browserDemo ? step.demoDetail ?? step.detail : step.detail}</p>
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

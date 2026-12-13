export function renderPreprintHeader(html: string, logo: string, version: number | undefined, record?: {reader: string; doi: string}) {
  const image = `<img alt="DraftMatter" src="data:image/svg+xml;base64,${logo}">`
  const masthead = `<div class="preprint-masthead">
    <div class="preprint-brand">${record ? `<a href="${record.reader}" aria-label="Read this paper on DraftMatter">${image}</a>` : image}</div>
    <div class="preprint-details"><span>Preprint · ${version ? 'Version ' + version : 'Next version'}</span>${record ? `<a href="${record.reader}">DOI ${record.doi}</a>` : '<span>Provisional DOI · assigned on publication</span>'}</div>
  </div>`
  const styles = `.preprint-masthead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1.5rem;padding-bottom:.8rem;margin-bottom:1.6rem;border-bottom:1px solid var(--line);break-inside:avoid;break-after:avoid}
    .preprint-brand img{display:block;width:9rem;height:auto}
    .preprint-details{display:flex;flex-wrap:wrap;align-items:baseline;gap:.25rem 1rem;font: .8rem/1.5 system-ui,sans-serif;color:var(--muted)}
    .preprint-details a{color:var(--accent);text-decoration:underline;text-underline-offset:.18em}`
  return html.replace('</style>', styles + '</style>').replace('<header>', '<header>' + masthead)
}

# DraftMatter request examples

Replace revisions and returned references with values from inspection. Omit
`protocolVersion` and `domain` when the selected MCP tool already supplies
them.

## Shorten an abstract while preserving the contribution

An author asks to shorten an abstract about a method for estimating canopy
cover. The abstract introduces the method, reports its evaluation in two
orchards, and ends with the sentence below. The comparison with earlier work
carries a citation elsewhere in the paragraph. Keep the method as the subject
and the two-orchard limit explicit. Select only the sentence that needs editing.

For example, after inspection and preview, submit this tracked replacement:

```json
{
  "action": "suggest",
  "mode": "suggest",
  "expectedRevision": "sha256:<inspection>",
  "idempotencyKey": "rewrite-introduction-claim-001",
  "actor": {"id":"agent:writer","name":"Local assistant"},
  "selector": {
    "kind": "quote",
    "quote": "Because the evaluation of this method was carried out in only two orchards, its performance in other growing conditions remains to be determined."
  },
  "proposal": "We evaluated the method in two orchards. Its performance elsewhere remains unknown.",
  "rationale": "Shorten the qualification while preserving the scope of the evaluation."
}
```

Read the proposed abstract alongside the original. Check the requested length
and that the contribution, quantitative result, and citation still read correctly.

## Write a result from a figure and a named value

An author asks for one Results sentence about canopy cover. In this example,
the inspected figure shows the irrigated treatment above the control at week
six. The corresponding current output publishes a difference of 8 percentage
points, calculated as irrigated minus control. No interval or test is reported.
Check the figure axes, series labels, time point, and the definition and units
of the published value before drafting.

The sentence as a reader would see it is “At week six, canopy cover was
8 percentage points higher in the irrigated treatment than in the control
(Figure 2).” In the manuscript, use the returned named value for the number
and a semantic cross-reference for the figure. Follow the named-value example
below once the prose target exists. Read the result in context and verify that
both links resolve. If the retained outputs are stale or disagree, report
which output needs checking before supplying a numerical comparison.

## Assess a claim when only the citation record is available

An author asks whether a cited study supports “The model predicts yield
across a wide range of climates.” The project record identifies the paper
and DOI, but only its title and bibliographic metadata are available. Answer
at the claim's location: “I could confirm which paper is cited. To verify
‘across a wide range of climates’, I need the passage describing the climates
used for evaluation and the corresponding prediction results.” Leave the
manuscript intact for this assessment. If the author supplies the passage,
check the sites, climate range, and evaluation metric before suggesting
wording that matches the study.

## Figure computation

```json
{
  "action": "create",
  "mode": "apply",
  "expectedRevision": "sha256:<inspection>",
  "idempotencyKey": "create-treatment-figure-001",
  "actor": {"id":"agent:analyst","name":"Local assistant"},
  "language": "python",
  "role": "figure",
  "source": "figure = plot_treatment_response(data)\nfigure.savefig(DRAFTMATTER_OUTPUT_PATH)",
  "selector": {"kind":"section-label","label":"sec-results"},
  "placement": "end",
  "caption": "Treatment response through time.",
  "alt": "Two treatment lines diverge after week four."
}
```

Run the returned cell reference under the latest revision:

```json
{
  "action": "run",
  "reference": "cell:<returned>",
  "expectedRevision": "sha256:<latest>",
  "idempotencyKey": "run-treatment-figure-001",
  "actor": {"id":"agent:analyst","name":"Local assistant"},
  "timeoutMs": 120000
}
```

Inspect the returned logs, hashes, environment, durable manifest path, and
`artifact:` reference. When the client supports images, inspect the MCP image
content before claiming the figure is correct.

## Table and named values

Create a `table` or `values` computation without identities:

```json
{
  "action": "create",
  "mode": "apply",
  "expectedRevision": "sha256:<inspection>",
  "idempotencyKey": "create-model-summary-001",
  "actor": {"id":"agent:analyst","name":"Local assistant"},
  "language": "r",
  "role": "table",
  "source": "summary <- publish_model_summary(fit)\nwrite.csv(summary, DRAFTMATTER_OUTPUT_PATH, row.names = FALSE)",
  "selector": {"kind":"heading","text":"Results"},
  "placement": "end",
  "caption": "Model estimates.",
  "publishedValues": ["sample_size", "mean_response"]
}
```

After a successful inspected run, insert a value semantically:

```json
{
  "action": "mutate",
  "mode": "apply",
  "expectedRevision": "sha256:<latest>",
  "idempotencyKey": "insert-sample-size-001",
  "actor": {"id":"agent:writer","name":"Local assistant"},
  "mutation": {
    "kind": "published-value",
    "operation": "insert",
    "selector": {"kind":"quote","quote":"The study included "},
    "placement": "after",
    "name": "sample_size"
  }
}
```

## Authoritative citation

Search first:

```json
{
  "action": "search",
  "query": "10.1016/j.envsoft.2019.104609",
  "sources": ["project", "zotero", "crossref"],
  "allowNetwork": true
}
```

Then add and cite the returned candidate:

```json
{
  "action": "add-and-cite",
  "mode": "apply",
  "expectedRevision": "sha256:<inspection>",
  "idempotencyKey": "cite-method-source-001",
  "actor": {"id":"agent:writer","name":"Local assistant"},
  "candidate": "citation-candidate:<returned>",
  "selector": {"kind":"quote","quote":"The model was calibrated."},
  "placement": "before",
  "locator": "p. 18"
}
```

## Final validation

```json
{"action":"publication"}
```

Report `ready` and any technical blockers. For a submission assessment,
include the scientific and editorial checks actually completed.

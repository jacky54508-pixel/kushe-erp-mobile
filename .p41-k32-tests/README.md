# K32 seal placement and future collection inputs

This successor starts at released K31 `6ea7380c8b90b1e12b12be2330389a925260682a`. The user requested proportionate company seals immediately above the company date, removal of the visible company-seal label from quotations and billing, and continuation of the first collection-reminder improvements. Existing business data must remain intact.

## Reviewed source boundary

The candidate may change the two print templates, their two scoped stylesheets and quotation paginator, the dashboard unbilled reader, the existing billing/project/defaults forms and their scoped control stylesheet, and narrowly enumerated Store regions. Other print route changes are cache literals only. The guard requires all old test suites, fixtures, source manifests and workflows to remain byte-identical.

The Store guard masks exactly three reviewed regions: snapshot-aware unbilled readers, explicit new-billing creation, and explicit project-default/save operations. It separately admits pure collection-planning helpers and two new exported read-only APIs. The existing unlocked-bill editor admits one exact recorded insertion that validates and synchronizes only explicitly supplied collection fields, and prevents moving the issue date beyond an existing due date. Its existing locks, monetary calculations, original-source handling and persistence remain byte-identical. Every byte outside these enumerated changes must still match production K31. In particular, loading and normalization, historical correction, receipts, payroll, commission, allowance rules and transaction coordination remain unchanged. Cloud synchronization, stored original company image assets and every Supabase source remain exact. No database migration or production transaction belongs to this test workflow.

The checked candidate manifest is frozen after implementation review:

```sh
python .p41-k32-tests/source_guard.py --output /owned/evidence/source --write-manifest
python .p41-k32-tests/source_guard.py --output /owned/evidence/source
```

## Explicit presentation successors

The entire K31 formal successor is loaded only after matching its production bytes. The K32 adapters record full unified diffs and original/derived SHA-256 values in `PRESENTATION_SUCCESSOR.json`. Only the following inherited expectations change:

1. Current documents must omit the visible `公司大小章` label. Pinned historical baseline documents still require their historical label. The customer signature remains required. These are the formal DOM assertion, K29 dense PDF assertion and K31 billing-style comparison assertion.
2. The existing formal verification calls now additionally require exactly one visible date per party, the same single decoded original seal above and centered over the company date, and the original image aspect ratio. The company block contains only the seal and date. The seal must paint on the final actual PDF page.
3. The cache version expected by the unchanged quotation export/recovery suite becomes `p41-k32-seals-collection-20261129-1`, shared with the real producer and caller.

Quotation dates keep the previous rules: valid saved quotation date for the company; blank client date; missing or invalid dates stay blank. Single and saved merged billing render their valid document date without writing it back. An ad-hoc multi-bill bundle has no separate saved signing date, so its signing-date fields remain blank; the source date range is not invented into a signing date.

No inherited monetary, original-line, note completeness, privacy, page-fit, page-limit, decimal precision, print-readiness, missing/corrupt seal, immutable source, storage or financial-tamper checks are removed. Dense 30-by-30 measured-page capacity is still required. A new seal geometry failure must be fixed in the renderer rather than bypassing the gate.

When Poppler is present, actual PDF text must contain both complete dates beside the seal on the final physical page and no company label. Windows artifacts without Poppler record a pending independent Unicode-text review rather than claiming that review passed. Both platforms still require exact browser date text, geometry, image aspect and actual final-page PDF paint operations.

The K32 PDF extraction explicitly requests `-enc UTF-8` so Windows Xpdf's default output encoding cannot silently discard embedded Chinese characters. This preserves the exact same complete-date counts, final-page requirements and no-label assertion. The actual UI waits pass their payloads with Playwright's keyword-only `arg=` parameter; their original behavioral assertions remain unchanged.

## Collection and reminder checks

`unbilled-reminder.cjs` runs the real Store and dashboard against synthetic immutable snapshots. It covers actual, fixed-total and mixed work; partial/exhausted contracts; worker duplication; exact snapshot selection; legacy fallback; historical record preservation; zero persistence and zero network requests.

`payment-terms.cjs` covers the real pure planners, valid dates and calendar boundaries, optional defaults, future new-bill snapshots and validation, explicit project saves, and explicit collection-field edits on unlocked bills. Its writer cases use the real ephemeral transaction coordinator with a captured synthetic acknowledgment transport; they are not represented as browser/IndexedDB tests. Automatic loading, unrelated edits and read-only views must not fill historical collection fields or change customer defaults from untouched project controls.

`payment-ui.py` complements these checks through actual desktop/mobile project and billing controls, explicit new-bill confirmation, optional/cleared/manual dates, and historical-data comparisons in isolated browser profiles. Its fixtures are synthetic. No production account, backup or customer record is used.

## Running the gate

```sh
python .p41-k32-tests/run_acceptance.py --output /owned/evidence --node-only
python .p41-k32-tests/run_acceptance.py --output /owned/evidence
```

The full workflow runs eight suites on Ubuntu and Windows: unchanged K31 projection; K32 unbilled and payment-term checks; all K31 adjusted UI-to-print routes; K29 dense/capacity/precision; K27 quotation export and recovery; seal-only asset readiness; and the new payment UI suite. It stores exact source hashes, machine results, screenshots and actual PDFs. Visual PDF review remains a required reviewer action before publication.

After those suites pass, `owner_previews.py` prints one quotation and one billing preview through the exact producer and renderer using the unchanged company heading and original company seal. All customer, project and transaction fields are explicitly fictional. The preview profiles reject storage access and external requests. The resulting PDFs retain complete sample content and the same seal/date assertions, and must each fit one A4 page. Original asset and source hashes are recorded for the final visual review.

The workflow is restricted to `p41-k32-seals-collection-20261129`. It does not push or merge main, alter beta, contact a production database, or write production business data.

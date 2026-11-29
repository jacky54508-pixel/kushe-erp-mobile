# K33 retention claim dates and reminders

This candidate starts at released K32 `0426f5b45d632e771e68f815b77f101f751324fe`. It adds an explicit retention claim date and reminders without guessing missing historical dates, changing money or creating a receipt when a date arrives. Existing business data must remain intact.

This document records the implementation and acceptance scope. It is not evidence of a passing run: the machine results, exact source manifest and visual review provide that evidence. The new manifest is frozen only after the final implementation and its exact diff have been reviewed.

## Exact source boundary

Only `assets/js/erp-store.js`, `assets/js/billing.js`, `assets/js/dashboard.js` and `index.html` may contain additions to existing source. Each addition uses a uniquely named pair of markers:

```javascript
// K33 RETENTION DESCRIPTIVE NAME BEGIN
// New code only; no historical source is placed inside this block.
// K33 RETENTION DESCRIPTIVE NAME END
```

HTML uses equivalent `<!-- K33 RETENTION DESCRIPTIVE NAME BEGIN -->` and `END` markers. Removing these entire addition blocks must restore every original byte, except for the following exact reviewed substitutions:

- The three existing Store, billing and dashboard script cache literals in `index.html` become `p41-k33-retention-reminders-20261129-1`.
- The existing dashboard retention attention object is wrapped by `KusheRetentionClaims.attentionItems(data,today)`, with the complete original object as the fallback.
- The existing dashboard attention action expression gains the exact retention-filter attribute before its unchanged cheque/module fallback.

The guard reverses these literal substitutions, requires each original and replacement exactly once, and compares the entire remaining file to K32. It does not accept general dashboard replacements or added dashboard blocks. Billing admits only the named `UI BRIDGE` insertion; its receipt and rendering code remain otherwise exact. Store admits exactly the `TRANSACTION GUARD`, `CLAIM PLANS`, `WRITER REGISTRATION` and `EXPORTS` blocks, in that order.

New runtime files are `assets/js/retention-claims.js` and `assets/css/retention-claims.css`. The only admitted index additions are exactly one of each:

```html
<link rel="stylesheet" href="assets/css/retention-claims.css?v=p41-k33-retention-reminders-20261129-1">
<script src="assets/js/retention-claims.js?v=p41-k33-retention-reminders-20261129-1"></script>
```

All other historical tracked files must match their K32 Git blob byte-for-byte, including existing tests, fixtures, source manifests, workflows, print templates, company assets, synchronization, authentication, payroll, commission and Supabase sources. The guard does not mask existing functions or permit whole-file replacements. New synthetic tests live only in `.p41-k33-tests/`, and the only new workflow is `.github/workflows/p41-k33-retention-reminders.yml`.

The K33 manifest records every permitted addition's name, byte count and SHA-256, plus the candidate source hashes. It supplements the unchanged historical manifests.

```sh
python .p41-k33-tests/source_guard.py --output /owned/evidence/source --write-manifest
python .p41-k33-tests/source_guard.py --output /owned/evidence/source
```

Do not run `--write-manifest` to hide a failure. Review and correct any insertion-boundary mismatch before freezing the final implementation.

## Required new behavior checks

The new Store and browser suites must cover the following behavior using fictional data and owned empty browser profiles:

- Missing dates remain missing when loading, rendering, searching or performing an unrelated edit. A missing or invalid date is not guessed from a billing date, receipt date or project end date.
- Past, today and future dates classify consistently in the business timezone. Leap dates, month/year boundaries, invalid calendar dates and explicit clearing are exercised.
- Reminders use verified outstanding retention and original source identities. Partial and complete collection, zero retention, approved allowances, saved merged sources and invalid financial evidence are handled without duplicate totals.
- Setting or clearing a date is an explicit operation. Success, validation rejection, cancelled edit, stale-version conflict, failed persistence and safe retry preserve unrelated fields and all monetary records.
- Reaching a claim date never posts receipts, bank transactions, allowances or commissions, and never changes a historical settlement status by writing during a read.
- Desktop and mobile controls retain their source identity, remain usable without horizontal clipping, and lead to the existing retention receipt workflow.
- Existing original billings, receivables, retention receipts, bank entries, invoices, payroll and commission records are checked before and after each read-only action and each metadata-only write.

## Public API and interface contract

`KuSheERPStore.retentionClaimRows(receivableId = '', asOf = businessDate(), source = currentState)` is a read-only projection. The optional source argument permits the dashboard and synthetic checks to classify the same snapshot. Rows retain the original receivable and billing identities, verified original/received/outstanding retention amounts, the latest explicit plan revision, its condition note and confirmation, and any invalid-source issues. Invalid financial evidence stays unknown; it is never silently converted to zero.

`KuSheERPStore.retentionClaimSnapshot(receivableId)` returns the source fingerprint used for stale-edit protection, or an empty string when the source cannot be verified. The fingerprint includes source records, linked receipts and allowance history, existing plan revisions and the current principal. Opening and cancelling the form do not create a plan or update this fingerprint.

`KuSheERPStore.saveRetentionClaimPlan(receivableId, input)` is an explicit protected Store writer. Its input requires `claimDate`, `conditionNote`, `conditionsConfirmed`, `expectedSnapshot` and a nonempty `idempotencyKey`. A changed plan appends one immutable event to `meta.retentionClaimPlans` and uses the existing transaction, audit and revision machinery. Matching retries are idempotent; stale sources, malformed histories, unauthorized principals and changed intents are refused. A no-change request does not create an empty plan ledger. No original financial record is written by this operation.

The manager shows `日期待確認` for an unspecified date, `請領條件待確認` when the date has arrived without confirmed conditions, `可請領` only when both requirements are satisfied, `7 日內到期` for a future date within seven days, and `尚未到期` for later dates. Fully collected sources show `已收回`; invalid identities, histories or amounts show `資料待核對`. Reminder groups are disjoint, use Taiwan's calendar date and include historical sources outside the currently selected billing month.

Editing a date or condition note clears the UI confirmation checkbox. The user must explicitly confirm the new conditions. `收保留款` opens the existing original receipt form; saving a plan or reaching a date never submits that form. Reminders exist inside the ERP interface and do not deliver notifications while the website is closed.

A changed source disables stale submission while preserving typed input. An uncertain persistence result keeps the submitted values and disables resubmission. A verified commit followed by a display or notification failure remains visibly marked as saved, with an instruction not to resubmit. Presentation failures must never be described as a failed business write.

## Focused unchanged regressions

The runner executes exactly these eight suites on each supported CI platform:

| Suite | Implementation | Required coverage |
| --- | --- | --- |
| Retention plans | New K33 `retention-plans.cjs` | Read-only classification, explicit append-only plan writes, identity, stale state, idempotency, principal and preservation checks |
| Print projection | Unchanged K31 `probe_print_projection.cjs` | Existing allowance-aware financial projections |
| Unbilled reminders | Unchanged K32 `unbilled-reminder.cjs` | Existing source-linked unbilled work reminders |
| Payment terms | Unchanged K32 `payment-terms.cjs` | Existing payment term and expected collection date rules |
| Retention interface | New K33 `retention-ui.py` | Twelve real Store/UI cases per platform, covering desktop and mobile |
| Payment interface | Unchanged K32 `payment-ui.py` | New billing drafts, explicit due-date edits, project defaults and unrelated legacy project edits |
| Receivables interface | Unchanged K29 `receivables_ui.py` | Existing merged-source balances, retention amounts, history, receipt entry identity and rendering without persistence |
| Financial interaction | New K33 `financial_regression.py` adapter | Original K30 `run_receipts` and `run_retention` functions, with unchanged financial assertions |

The four Node suites run against the candidate's actual production source. The original K32 and K29 browser files and their assertions remain byte-identical to K32's released tree.

The new retention UI suite executes six scenarios at both desktop and mobile sizes: historical read/cancel/reload; explicit save/edit/clear; all reminder categories, homepage links, search and IME; stale-edit refusal and the original collection-form bridge; a display read failure after a real commit; and a notification failure after a real commit. In the two failure scenarios, the real Store performs the business transaction exactly once. Only the subsequent display read or toast is faulted. The suite verifies the visible saved/avoid-resubmission message and reloads the durable state to prove that no replay occurred.

For actual receipt and allowance interactions, use the unchanged K30 `run_receipts` and `run_retention` functions through a small explicit K33 runner, after verifying the inherited module's baseline hash. These exercise effective receipt capacity, overcollection refusal, editing and deleting a retention receipt, and preservation of original bank and retention records. Any required adapter must live in K33, record its reason and source identity, and preserve the inherited financial assertions.

Do not rewrite K32's frozen source manifest or invoke it as though a new K33 Store were the old K32 source. Any historical assertion incompatibility must be reported and examined before adding an explicit successor. No assertion is silently relaxed.

The feature reuses the existing browser Store transaction system and its compare-and-swap (CAS) checks. Trusted-device persistence and temporary-session cloud commits retain their existing infrastructure; this candidate adds no server endpoint, schema or migration. The acceptance scope verifies the new client behavior and relevant existing financial paths. It does not claim exhaustive verification of the existing server, full snapshot replacement, every restore path or every recovery scenario.

## Candidate-only CI

The new workflow runs on Ubuntu and Windows only for `p41-k33-retention-reminders-20261129`. A manually selected main or beta ref cannot execute its job. It has repository read permission only, contains no deployment action, and uses no production session, database credentials or business records.

The workflow verifies scope and syntax, prepares pinned browser dependencies, then invokes:

```sh
python .p41-k33-tests/run_acceptance.py --output /owned/evidence
```

The runner writes machine-readable results containing the exact head commit, source hashes, individual suite outcomes, browser failures and external-request observations. The source guard checks 218 untouched historical files and all 112 historical test files, then restores the four narrowly changed source files to their exact released K32 bytes. Artifacts contain synthetic evidence only. Source freeze, all eight required suites and final interface review are required before considering publication.

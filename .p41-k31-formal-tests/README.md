# K31 formal billing and quotation documents

The user explicitly requested publication of K31, the attached formal white-paper style for all billing and quotation output, removal of the company logo, and preservation of every existing business record. The original company seal and customer signature remain required.

## Source boundary

This is an explicit presentation successor to verified K31 commit `99c2176c8eaf8a5fb1b5b0ba85250fa4962086a6`, based on released K30 `fdc581d5c8ec36b7c41d33263e0f71ed37ba82bf`.

Only two print HTML templates, a shared scoped stylesheet, exact document cache literals and the quotation paginator's company-image identity guard may change. The image guard now requires zero logo elements and the same unique original seal. Its exact two source replacements are checked separately; every page-layout, note-preservation, line, pricing and signature algorithm stays unchanged. The Store, cloud synchronization, allowance projection, payroll, commission, daily entry, stored company assets and every Supabase file remain byte-identical to the predecessor. The seven cache-only files must remain byte-identical after normalizing the specifically reviewed old/new version literals.

All historical verification files, including the complete K31 suite, source manifest and workflow, remain unchanged. They are retained as evidence of their original releases. The source guard rejects new business code, generated evidence, private customer records, databases or unrelated files.

Root freezes the manifest only after the candidate is reviewed:

    python .p41-k31-formal-tests/source_guard.py --output /owned/evidence/source --write-manifest
    python .p41-k31-formal-tests/source_guard.py --output /owned/evidence/source

## Explicitly superseded presentation assertions

Historical logo-presence assertions and unchanged billing screenshot/HTML/PDF assertions conflict with the user's new authorized presentation. They are not silently disabled. `successor_acceptance.py` verifies that each historical source file exactly matches the predecessor, derives an in-memory successor with exact unique changes, and writes the complete unified diff and SHA-256 provenance to `PRESENTATION_SUCCESSOR.json`.

The permitted assertion changes are:

1. Candidate output must contain **zero logo DOM elements**, one decoded visible company seal, centered company/document headings, white physical paper and no decorative wave/title gradient. The actual PDF must paint the retained seal. Pinned historical baseline still must contain its original logo and seal.
2. The original K27 billing screenshot/HTML/PDF byte-identity comparison is replaced with exact table-cell, summary, note and payload comparison, exact PDF monetary-token and item-occurrence comparison, A4 and readable formal rendering on desktop/mobile. It requires a one-page short ordinary bill, preserves all source and storage invariants, and confirms that quotation pagination does not run on billing.
3. The expected quotation module version is updated to the new literal shared by the actual producer, caller and export URL. Existing stale/missing/wrong-version recovery tests still execute.
4. Exact candidate CSS/helper resources are added to the owned allowlist. Historical documents receive unused inert placeholders for dependencies they never referenced.

Every other inherited arithmetic, line precision, complete-note, privacy, date-role, page fit, original-document, storage, tamper-blocking and error check runs unchanged. The dense-billing measured-fit engine and its 30-by-30 one-page checks are not replaced. The first formal CI caught the old quotation paginator requiring the removed logo; the runtime identity guard was corrected rather than relaxing readiness or test assertions.

## Real verification

Both Linux and Windows run these five suites with only synthetic fixtures and owned loopback resources:

- Unchanged K31 real-Store read-only projection test: eight groups / 44 checks.
- All 11 K31 actual UI-to-print cases: partial payment, pending cheque, unpaid retention, decimal original lines, mobile, original copies, ad-hoc bundle, mixed-stage saved group, later receipt/invoice issuance, reversal and financial tampering.
- All K29 dense PDF/capacity and image-readiness cases, including original and summary rows, four-decimal precision, long Chinese text, long notes, retention and 50-row limit.
- All K27 real quotation UI/export routes and recoveries: actual, mixed, fixed total, legacy, manual, long and toolbar paths; original public/line notes and backup prices; blank customer date and source-date company signature; contract packing and failure handling.
- Six additional renderer cases prove that an absent logo asset no longer blocks billing/quotation/bundle, while a corrupt seal still prevents both manual and automatic print. No real company image is used.

Printed PDF artifacts include page text, page geometry, exact served-source hashes, screenshots and Linux Poppler-rendered page images. Root must visually inspect the final candidate pages before publication. Browser print calls are observed; operating-system print dialogs and production customer transactions are not exercised.

Run:

    python .p41-k31-formal-tests/run_acceptance.py --output /owned/evidence

The old candidate workflow remains frozen on its old branch. The new workflow runs on `p41-k31-formal-documents-20261128` and records the exact tested head. No direct write to main and no database migration is part of this gate.

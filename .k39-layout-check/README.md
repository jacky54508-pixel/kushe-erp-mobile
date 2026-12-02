# K39 whole-ERP screen consistency candidate

The user requested a complete, coherent layout review after accepting K38.1 on
desktop and mobile. Existing business data must never be changed. This candidate
starts from accepted main `9507478842b2ca94887212c4b694812072c7b64c` and is not a
production release. Main and Beta require their existing publication workflow.

## Presentation contract

- Retain K35 navigation, colors, established headings and key financial cards.
- Primary record names use 16px; normal table/filter/control text 14px; supporting
  text 13px. Preserve legible 16px editable controls on narrow screens.
- Match numeric column headers and values on the same right edge, using tabular
  figures. Keep names/IDs as text and preserve exact status wording.
- Align table headers, single receivable rows and project summaries using the
  same available width. Borders and grouping must not displace column content.
- Keep original mobile views and natural wrapping. Preserve the dedicated
  horizontal scroll containers for tables that genuinely need them.
- A normal single-line input/control is 40px, increasing to 44px at narrow
  widths. Multi-line content grows naturally; no clipping or text replacement.
- Financial summary cards choose their column count from available space so
  amounts remain on one line. Labels and explanatory text can still wrap.
- Existing PDF/print rules and every application JavaScript file remain exact.

## Files

`layout-foundation-k39.css` holds common numeric and control alignment.
`layout-finance-k39.css` handles the six financial module exceptions.
`layout-modules-k39.css` handles project, work, material, personnel and settings
exceptions. Each file is wholly inside screen media rules. The sole index change
is the three versioned stylesheet links.

## Isolation and acceptance

`source_guard.py` compares every original source blob to accepted K38.1, checks
the exact index delta and the additions allowlist. `audit_layout.py` runs the
actual ERP modules against the existing synthetic Store fixture in new browser
contexts; all requests outside its owned loopback fixture are blocked. It saves
baseline/candidate screenshots, geometry, typography and raw storage evidence.
The `--edges` cases use synthetic long names and ten-digit amounts in real
source records, and exercise the material filters at intermediate widths.
Money text ranges must remain on one line; viewport and genuine clipping
ancestors are checked with fixed-position containing blocks respected.
The original K35/K36 interface and K34 accounting regressions remain unchanged.

No production login, Supabase access, cloud upload/restore, real backup, customer
record, or data migration belongs in this workflow. User acceptance of K38.1
does not stand in for acceptance of this new candidate.

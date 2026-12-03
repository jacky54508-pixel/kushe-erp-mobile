# K40 isolated list acceptance

This directory adds review helpers. No existing test or application writer is
replaced. The exact released K39 source is commit
`03deb37b681c15212ca20b05308ef0c6cac46fe9`, tree
`d28af99b1734da8c4e65c4171ab9010b4f0fcd6a`.

## Scope

- Five real modules: quotations, billings, materials, employees, daily work.
- Widths 1440, 1024, 768, 390, 320, plus 621 and 820 transition boundaries.
- Same owned fixture is rendered by the released baseline and the candidate in
  separate browser profiles. Every original desktop row field, action attribute,
  record ID, disabled state, original click-handler source and selection state
  is compared. Original mobile quote content/actions are also compared.
- The unchanged fixture creates one unbilled batch through the real Store. Only
  during pre-baseline setup, its clock/RNG UID inputs are deterministic between
  the two profiles. Both inputs are restored before snapshots and interactions;
  no Store method or original business handler is replaced.
- Eight explicit quote witnesses cover draft, sent, confirmed/unused,
  confirmed/used, void, long Chinese/Latin names, signed ten-digit amounts,
  sparse fields and the last row. Empty search results are exercised.
- Existing quote view/edit handlers open and close; native destructive or
  revision confirmations are dismissed. No business write is accepted.
- Menus are tested with Enter/Space, Escape with focus restoration, outside
  clicks, real scrolling, first/last rows, switching menus, and controlled
  app/view hiding with exact visibility restoration. Panel/button hit testing
  proves actual reachability. A separate profile disables Popover support to
  exercise the fallback without altering application code. The native profile
  must use the active top-layer Popover; the forced fallback must not.
- Visible primary/More pairs must share a horizontal center line. Five normal
  synthetic quote rows must fit within 110px, while long-name, sparse and signed
  large-amount edge rows retain natural heights and are checked for complete
  text separately. No fixed product row height is introduced by the test.
- After menus/dialogs finish, normal original-container scrolling places the
  table/card list below the sticky top bar for an actual viewport comparison.
  These `*-list.png` screenshots do not crop failures or alter layout styles.
- Full IndexedDB/durable/emergency, public Store and local/session snapshots
  are captured before and after; each module and cancelled action also checks
  equality. Non-loopback requests are blocked by the unchanged K35 fixture.

## Source boundary

`source_guard.py` protects all original files except index and the declared five
presentation modules. Within those modules it permits only the desktop action
cells, quote action/row markup and the daily markup-wrapper helper. Original
calculation prefixes, permission logic, mobile templates and event handlers
remain byte-identical. Store, sync, auth, print/PDF sources, historical tests and
existing workflows are protected. All three added CSS files must be screen-only.

## CI

The new workflow runs only on the candidate branch, has contents-read permission,
contains no secrets or deployment job, and uploads original failures as evidence.
Baseline UI findings may exist and remain FAIL. Each baseline module runs in an
independent owned profile. Its complete field/action/handler reference and full
before/after storage equality are required even if a recorded original control
cannot be clicked. Interaction completion is recorded separately. Failure
cleanup tries only existing reachable footer/backdrop controls, then the context
closes; it never invokes an application handler programmatically. No external or
page errors are allowed. Candidate interaction failures remain strict gates.
The unchanged K39 audit and existing financial/interface/commission/permission
regressions also run on the same candidate head.

This proves the declared synthetic scenarios and source boundary. It does not
claim a production login, real cloud synchronization, every possible record or
every authorization role has been tested. Natural descriptive wrapping and
existing internal table scrolling are allowed; clipped controls and split
financial values are not.

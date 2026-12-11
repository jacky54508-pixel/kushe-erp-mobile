# Customer master name linkage regression

All records in this directory are synthetic. The tests never open a production
ERP URL, Supabase connection, user backup, or existing browser profile.

## Exact Store and print contracts

```sh
node .customer-link-tests/customer_link_contract.cjs --output .customer-link-tests/artifacts/contract.json
node .customer-link-tests/bank_counterparty_contract.cjs --output .customer-link-tests/artifacts/bank-contract.json
```

The fixture executes the actual Store transaction coordinator with an in-memory
commit transport. `saveCustomer`, saved group creation, and allowance posting
are genuine Store calls. Reads are checked against the complete published
snapshot and commit count.

Coverage includes stable customer IDs, missing/duplicate/conflicting IDs,
explicit billing and receivable links, project reassignment, current invoice,
retention and unbilled views, current quotation/single/bundle print projections,
and original print editions. Saved combined documents are exercised both with
and without allowances. Customer identity, work detail, money, and snapshot
anchor changes must still be rejected.

The expected behavior is a current presentation name. Stored billing,
receivable, invoice, receipt, bank, payroll, allowance and saved-document
snapshots remain unchanged by presentation reads. Original and historical
document editions retain their saved names.

The bank contract executes the exact private bank display functions with the
actual central Store resolver. It covers receipt and retention aliases,
missing/duplicate links, inconsistent customers or bank transaction IDs, and
vendor/salary rows that must keep their own counterpart names. It does not add
any public application API for test access.

## Real browser UI and PDFs

```sh
python .customer-link-tests/browser_customer_link.py --output .customer-link-tests/artifacts/browser
```

Requires Playwright, a compatible Chromium binary, pypdf and Pillow. Playwright's
installed browser is used by default. `PLAYWRIGHT_BROWSERS_PATH` can select an
isolated installation; `KUSHE_TEST_BROWSER` explicitly selects a browser binary.

The browser suite uses fresh profiles at 1440 px and 390 px, an enumerated
loopback-only HTTP server, genuine IndexedDB fixtures and Store writers, and
real billing, receivable, quotation, invoice and bank UI modules. It verifies
new-name search and display, then blocks storage writers during observation.
Real saved-group print handoff uses the production BroadcastChannel route.
The generated single, quotation, current combined and historical combined PDFs
are checked for the selected customer name and A4 page size. Synthetic company
images are served by the existing PDF fixture helper.

Generated results, screenshots and PDFs are ignored by git under `artifacts/`.
They are test evidence rather than application data or published documents.

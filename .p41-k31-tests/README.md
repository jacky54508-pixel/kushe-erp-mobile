# K31 adjusted billing PDF acceptance

This gate is a print-only successor to published K30 commit `fdc581d5c8ec36b7c41d33263e0f71ed37ba82bf`.
It does not change the Store, cloud synchronization, database schema, financial writers, payroll or existing test files.
All fixtures are public-safe synthetic records served on an owned loopback origin. No user backups, credentials or production accounts are loaded.

## Evidence boundaries

- `source_guard.py` preserves all 86 historical acceptance files, including K30's source gate and manifest. K30's historical statement that six print files were unchanged remains true of K30. K31 explicitly reviews changes to those print paths; it does not rewrite that older statement.
- `probe_print_projection.cjs` executes the exact Store readers, adjustment helper and producers. Its synthetic immutable events are shaped by actual Store previews. This proves read-only arithmetic and source checks, not browser persistence or writer behavior.
- `browser_print.py` creates approved events with real Store writers in empty synthetic profiles. After setup, it observes the actual single, ad-hoc bundle and saved-group print buttons, generated payloads, Chromium PDF output, storage write traps and durable snapshots.
- `legacy_print_resources.py` runs the existing K29 PDF and K27 quotation assertions unchanged. It adds only the new exact helper resource to their fixture servers. Historical baseline HTML does not reference that resource. The adapter records both source hashes.

The former K30 UI assertion that an entire print payload remains identical before and after a new allowance is intentionally not a K31 candidate assertion: the new separate `billingAdjustment` carrier must change. K31 instead requires every original amount and work row to remain exact and tests the new effective amounts independently.

## Focused cases

The synthetic cases cover partially paid and unpaid bills, collected retention, pending cheques distinct from received money, original-copy editions, two-source sums, reversals, invalid source identity, malformed amounts, and escaped public notes without private invoice/agreement evidence. A mixed-stage saved group has a pending invoice source reduced and an already-issued source allocated zero; ordinary later receipt and invoice issuance must not require rewriting its saved document. Current PDF and historical PDF remain separate.

Ordinary fractional work lines use the Store's rounded total. Their original values remain unchanged. A true line-total mismatch is rejected at the actual HTML renderer; a producer returning preserved source values is not evidence that printing is permitted.

## Commands

```sh
python -B .p41-k31-tests/source_guard.py --output /tmp/k31-source
python -B .p41-k31-tests/run_acceptance.py --node-only --output /tmp/k31-node
python -B .p41-k31-tests/run_acceptance.py --output /tmp/k31-acceptance
```

The full runner needs Playwright, Chromium, pypdf and Pillow. Linux PDF verification also uses Chinese fonts and Poppler. A missing local browser is reported as blocked, never as passing PDF evidence. The candidate-only GitHub Actions workflow runs Linux and Windows; it has read-only repository permissions and no deployment or database step.

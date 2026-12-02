#!/usr/bin/env python3
"""Run frozen K24 recovery assertions with one explicit modern device fixture.

Only the ordinary durable-writer rollback case receives trusted-device metadata
after its original empty-profile/synthetic seeder succeeds. The original K23
defect reproduction and the other 27 cases keep their original HTML context.
No application API, fault injection, assertion or expected result is replaced.
The missing-trust refusal remains an explicit K38 device acceptance case.
"""
import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k24-tests'))
import k24_browser_recovery as legacy

EXPECTED = {
    '.p41-k24-tests/k24_browser_recovery.py': 'ff187e426e42c4db3b7cc70d719420fe61b2d53a514906714ae87f1c466bee1f',
    '.p41-k24-tests/k23_browser_recovery.py': '6f986c9e3ffa9c0de34c30341346d0ce3f5ff2f433e1bc57d2c027ff8522d53b',
}
ADAPTER = '''<script>
// Explicit device metadata for this one owned, otherwise writable fixture.
(() => {
  const originalSeed=window.__k23Seed;
  window.__k23Seed=async function(raw) {
    const originalObservation=await originalSeed(raw);
    if(location.hostname!=='127.0.0.1'||window.__k23Seeded!==true
      ||window.__k23Principal!=='SYN-K23-OWNER'
      ||raw.idb?.main?.meta?.k21Synthetic!==true)throw Error('K38_TRUST_FIXTURE_REQUIRES_ORIGINAL_SYNTHETIC_SEED');
    const key='kushe_erp_device_trust_v1';
    if(localStorage.getItem(key)!==null)throw Error('K38_TRUST_FIXTURE_MUST_NOT_REPLACE_EXISTING_METADATA');
    const record=JSON.stringify({schema:'kushe-device-trust-v1',version:1,mode:'trusted',userId:'SYN-K23-OWNER',updatedAt:'2026-06-01T00:00:00.000Z'});
    localStorage.setItem(key,record);
    if(localStorage.getItem(key)!==record)throw Error('K38_TRUST_FIXTURE_VERIFY_FAILED');
    if(JSON.stringify(await window.__k23ReadRaw())!==JSON.stringify(originalObservation))throw Error('K38_TRUST_FIXTURE_CHANGED_BUSINESS_OBSERVATION');
    return originalObservation;
  };
})();
</script>'''


def source_hashes():
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in EXPECTED}


def main():
    assert source_hashes() == EXPECTED, 'Original recovery test source changed'
    k = legacy.k
    original_case, original_html = legacy.ordinary_rollback, k.HTML
    assert original_html.count('</body>') == 1
    adapted_html = original_html.replace('</body>', ADAPTER + '</body>')
    calls = []

    def trusted_ordinary(browser, server, report, source):
        assert k.HTML == original_html, 'Another fixture adapter is active'
        calls.append('ordinary-customer-writer-rollback-unchanged')
        report.result['k38FixtureAdapter'] = {
            'case': calls[-1], 'adds': 'explicit synthetic trusted-device metadata after original seeding',
            'originalAssertionsPreserved': True, 'otherCasesAndPinnedBaselineUnchanged': True,
            'applicationMethodsReplaced': False, 'businessSnapshotChangedByAdapter': False,
        }
        k.HTML = adapted_html
        try:
            return original_case(browser, server, report, source)
        finally:
            k.HTML = original_html

    output = Path(sys.argv[sys.argv.index('--output') + 1]).resolve()
    completed = False
    legacy.ordinary_rollback = trusted_ordinary
    try:
        legacy.main()
        assert calls == ['ordinary-customer-writer-rollback-unchanged'], 'Adapter scope was not exactly one case'
        completed = True
    finally:
        legacy.ordinary_rollback, k.HTML = original_case, original_html
        preserved = source_hashes() == EXPECTED
        proof = {
            'schema': 'kushe-k38-recovery-fixture-adapter-v1',
            'status': 'PASS' if completed and preserved else 'FAIL',
            'casesAdapted': calls, 'historicalSourceSha256': source_hashes(),
            'historicalSourceFilesUnchanged': preserved,
            'originalAssertionsAndFaultInjectionPreserved': True,
            'other27CasesAndPinnedBaselineUnchanged': True,
            'reason': 'The ordinary rollback case requires an authorized durable writer; K38 rejects an authenticated session without explicit device trust.',
            'negativeControl': '.k38-tests/device_mode.py missing-trust-record case',
            'productionBusinessDataAccessed': False,
        }
        output.mkdir(parents=True, exist_ok=True)
        (output / 'FIXTURE_ADAPTER.json').write_text(json.dumps(proof, ensure_ascii=False, indent=2) + '\n')
        assert preserved, 'Original recovery test bytes changed'


if __name__ == '__main__':
    main()

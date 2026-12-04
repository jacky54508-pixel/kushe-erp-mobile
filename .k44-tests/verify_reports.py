#!/usr/bin/env python3
"""Validate complete K44 candidate evidence against the tested source commit."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '22f1fce62e3169ac1e4565e0dd98d138307e5704'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--result', type=Path, required=True)
    parser.add_argument('--expected-head', required=True)
    parser.add_argument('--baseline-result', type=Path)
    args = parser.parse_args()
    r = json.loads(args.result.read_text())
    assert r['status'] == 'PASS', r.get('status')
    assert not r.get('exception') and not r.get('error') and not r.get('profileExceptions')
    assert r['productionDataTouched'] is False
    assert r.get('externalRequests', []) == [] and r.get('pageErrors', []) == []
    checks = r['checks']
    assert len(checks) > 10 and all(isinstance(c['passed'], bool) for c in checks)
    assert all(c['passed'] for c in checks) and r['failCount'] == 0
    assert sum(c['passed'] for c in checks) == r['passCount']
    assert r.get('headCommit', r.get('head', args.expected_head)) == args.expected_head
    assert subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip() == args.expected_head
    for path, sha in r.get('sourceSha256', {}).items():
        assert hashlib.sha256((ROOT / path).read_bytes()).hexdigest() == sha, path
    if args.baseline_result:
        b = json.loads(args.baseline_result.read_text())
        assert b['status'] == 'BASELINE_REPRODUCED' and not b.get('exception') and not b.get('error')
        assert not b.get('unexpectedFailures') and not b.get('profileExceptions')
        assert b['productionDataTouched'] is False and not b['externalRequests'] and not b['pageErrors']
        assert b['failCount'] > 0 and sum(not c['passed'] for c in b['checks']) == b['failCount']
        assert b.get('headCommit', b.get('head')) == BASE
        assert r.get('harnessSha256') == b.get('harnessSha256')
        for path, sha in b['sourceSha256'].items():
            raw = subprocess.check_output(['git', 'show', BASE + ':' + path], cwd=ROOT)
            assert hashlib.sha256(raw).hexdigest() == sha, path
        if 'baselineResultSha256' in r:
            assert r['baselineResultSha256'] == hashlib.sha256(args.baseline_result.read_bytes()).hexdigest()
    if r['schema'] == 'k44-original-form-guard-ui-v1':
        assert r['completedDevices'] == ['desktop', 'mobile']
        assert len(r['cases']) == 16 and all(c['complete'] for c in r['cases'])
        assert r['storageEvidence'] and all(e['equal'] for e in r['storageEvidence'])
        assert len(r['saveEvidence']) == 2
        assert r['originalBusinessHandlersReplaced'] is False and r['originalTestsModified'] is False
    elif r['schema'] == 'k44-scope-copy-ui-v1':
        assert set(r['observations']) == {'desktop', 'mobile', 'mobile-small'}
        assert set(r['storageEvidence']) == {'desktop', 'mobile', 'mobile-small'}
        assert all(e['equal'] for e in r['storageEvidence'].values())
        assert r['businessCommits'] == 0
    elif r['schema'] == 'k44-real-cloud-editor-v1':
        assert len(r['cases']) == 10 and all(c['passed'] for c in r['cases'])
    elif r['schema'] == 'k43-billing-responsive-ui-v1':
        assert len(r['cases']) == 8 and all(c['complete'] and c['storageUnchanged'] for c in r['cases'])
        assert all(e['equal'] for e in r['storageEvidence'].values())
        assert r['commits'] == 0
    print(json.dumps({'status': 'EVIDENCE_COMPLETE', 'schema': r['schema'],
                      'head': args.expected_head, 'passed': r['passCount'], 'failed': 0}))


if __name__ == '__main__':
    main()

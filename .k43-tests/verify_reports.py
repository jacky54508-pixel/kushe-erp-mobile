#!/usr/bin/env python3
"""Require exact-head, complete, isolated K43 billing evidence."""
import argparse
import hashlib
import json
from pathlib import Path

BASE = '0ccaeea2eb6c4aa6f28a9f9c2fb6c673b93e9048'
PROFILES = {str(w) for w in [1642, 1440, 1366, 1024, 821, 390, 360]} | {'1440-fallback'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=['baseline', 'candidate'], required=True)
    parser.add_argument('--result', type=Path, required=True)
    parser.add_argument('--expected-head', required=True)
    parser.add_argument('--baseline-result', type=Path)
    args = parser.parse_args()
    r = json.loads(args.result.read_text())
    assert r['schema'] == 'k43-billing-responsive-ui-v1'
    assert r['mode'] == args.mode and r['baseCommit'] == BASE
    assert r['headCommit'] == args.expected_head
    assert not r.get('exception') and not r.get('error')
    assert r['productionDataTouched'] is False and r['syntheticOnly'] is True
    assert r['businessHandlersReplaced'] is False and r['originalTestsModified'] is False
    assert r['externalRequests'] == [] and r['pageErrors'] == [] and r['commits'] == 0
    assert set(r['profiles']) == PROFILES
    assert {c['profile'] for c in r['cases']} == PROFILES and len(r['cases']) == len(PROFILES)
    assert all(c['complete'] and c['referenceCaptureComplete'] and c['storageUnchanged']
               and not c.get('exception') for c in r['cases'])
    assert set(r['storageEvidence']) == PROFILES and set(r['signatures']) == PROFILES
    for profile, evidence in r['storageEvidence'].items():
        assert evidence['equal'] is True and evidence['commits'] == 0
        assert evidence['before'] == evidence['after']
        for suffix in ['before', 'after']:
            snap = json.loads((args.result.parent/(profile+'-'+suffix+'.json')).read_text())
            actual = hashlib.sha256(json.dumps(snap, ensure_ascii=False, sort_keys=True,
                                              separators=(',', ':')).encode()).hexdigest()
            assert actual == evidence[suffix]
        assert set(r['signatures'][profile]) == {'grouped', 'expanded', 'original'}
        for state in ['grouped', 'expanded', 'original']:
            assert (args.result.parent/'screenshots'/(profile+'-'+state+'.png')).is_file()
            assert (args.result.parent/(profile+'-'+state+'-geometry.json')).is_file()
    checks = r['checks']
    assert len(checks) > 100 and all(isinstance(c['passed'], bool) for c in checks)
    passed = sum(c['passed'] for c in checks)
    failed = len(checks)-passed
    assert passed == r['passCount'] and failed == r['failCount']
    assert r['failures'] == [c for c in checks if not c['passed']]
    assert r['sourceSha256'] and r['harnessSha256'] and len(r['testSha256']) == 64
    if args.mode == 'baseline':
        assert r['status'] == 'BASELINE_REPRODUCED' and failed > 0
        assert all(c['category'] == 'layout' for c in r['failures'])
    else:
        assert r['status'] == 'PASS' and failed == 0
        assert args.baseline_result, 'The exact reference evidence must be supplied'
        reference = json.loads(args.baseline_result.read_text())
        assert reference['status'] == 'BASELINE_REPRODUCED' and reference['headCommit'] == BASE
        assert r['baselineResultSha256'] == hashlib.sha256(args.baseline_result.read_bytes()).hexdigest()
        assert r['testSha256'] == reference['testSha256']
        assert r['harnessSha256'] == reference['harnessSha256']
        assert r['signatures'] == reference['signatures']
        for name, sha in reference['sourceSha256'].items():
            assert name == 'index.html' or r['sourceSha256'][name] == sha
    print(json.dumps({'status': 'EVIDENCE_COMPLETE', 'mode': args.mode,
                      'head': args.expected_head, 'passed': passed, 'failed': failed,
                      'profiles': len(PROFILES), 'storedDataUnchanged': True}))


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""Require complete browser evidence; baseline defects never become UI passes."""
import argparse
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=('baseline', 'candidate'), required=True)
    parser.add_argument('--result', type=Path, required=True)
    parser.add_argument('--expected-head', required=True)
    args = parser.parse_args()
    report = json.loads(args.result.read_text())
    assert report['mode'] == args.mode
    assert not report.get('exception') and not report.get('error')
    assert report.get('headCommit', report.get('head')) == args.expected_head
    assert report['productionDataTouched'] is False
    assert report['externalRequests'] == [] and report['pageErrors'] == []
    checks = report['checks']
    assert len(checks) > 20 and all(isinstance(c['passed'], bool) for c in checks)
    passed = sum(c['passed'] for c in checks)
    failed = len(checks) - passed
    assert passed == report['passCount'] and failed == report['failCount']
    assert len(report['cases']) >= 2
    evidence = report['storageEvidence']
    assert set(evidence) == {'desktop', 'mobile'}
    assert all(e['equal'] is True for e in evidence.values())
    assert all(e.get('commits', 0) == 0 for e in evidence.values())
    if args.mode == 'candidate':
        assert report['status'] == 'PASS' and failed == 0
    else:
        assert report['status'] in ('BASELINE_REPRODUCED', 'BASELINE_DEFECTS_REPRODUCED')
        assert failed > 0, 'The original defects must remain recorded as failed checks'
        assert not report.get('unexpectedFailures')
    print(json.dumps({'status': 'EVIDENCE_COMPLETE', 'mode': args.mode,
                      'head': args.expected_head, 'passed': passed, 'failed': failed,
                      'storedDataUnchanged': True}))


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""K38 isolated acceptance; run released assertions unchanged.

Only synthetic fixtures, owned loopback browser profiles, and captured network
transports are used. Production ERP, Auth, Supabase and business backups are not
available to this workflow. Failing evidence is retained, never relabeled PASS.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import traceback

ROOT = Path(__file__).resolve().parents[1]
BASE = 'b76d4b04fbc308ee934cc5f1948403ca90c789c4'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--group', choices=('finance', 'device', 'sync', 'commission', 'interface', 'documents', 'recovery', 'node'), required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    py = sys.executable

    def test(name, script, *extra, node=False, outfile=False):
        return name, ['node' if node else py, script, *extra, '--output', str(out / name / 'RESULT.json' if outfile else out / name)]

    groups = {
        'finance': [
            test('finance-safety', '.k38-tests/finance_safety.py'),
            test('receivables-finance', '.p41-k34-tests/acceptance.py'),
            test('allowance-store', '.p41-k30-tests/k30_browser_store.py'),
        ],
        'device': [test('device-mode', '.k38-tests/device_mode.py')],
        'sync': [
            test('cloud-contract', '.p41-k30-tests/cloud_allowance_contract.cjs', node=True, outfile=True),
            test('editor-contract', '.p41-k30-tests/sync_editor_contract.cjs', '--mode', 'candidate', node=True, outfile=True),
            test('editor-browser', '.p41-k29-tests/sync_browser.py', '--mode', 'candidate'),
            test('permission-recovery', '.k38-tests/legacy_permission_acceptance.py'),
        ],
        'commission': [
            test('k37-agreed-rates', '.p41-k37-tests/browser_store.py', '--baseline-store', str(out / 'baseline-k36-store.js')),
            test('k37-daily-ui', '.p41-k37-tests/interface_acceptance.py'),
            test('paid-month', '.p41-k28-tests/k28_browser_store.py'),
            test('agreement-policy', '.p41-k30-tests/k30_policy_browser_store.py'),
        ],
        'interface': [
            test('all-modules', '.p41-k35-tests/interface_acceptance.py'),
            test('project-history', '.p41-k36-tests/interface_acceptance.py'),
            test('history-model', '.p41-k36-tests/model_test.cjs', node=True, outfile=True),
        ],
        'documents': [test(name, '.p41-k32-tests/acceptance_successor.py', '--suite', name)
                      for name in ('adjusted', 'dense', 'quotations', 'assets')],
        'recovery': [test('recovery-retry', '.k38-tests/recovery_acceptance.py',
                         '--baseline-store', str(out / 'baseline-k23-store.js'),
                         '--candidate-store', 'assets/js/erp-store.js',
                         '--candidate-sha256', hashlib.sha256((ROOT / 'assets/js/erp-store.js').read_bytes()).hexdigest(),
                         '--evidence', '.p41-k24-tests/fixtures')],
        'node': [
            test('security-modules', '.k38-tests/security_modules.js', node=True, outfile=True),
            ('payment-terms', ['node', '.p41-k32-tests/payment-terms.cjs', str(ROOT)]),
            ('unbilled-reminder', ['node', '.p41-k32-tests/unbilled-reminder.cjs', str(ROOT)]),
            test('print-projection', '.p41-k31-tests/probe_print_projection.cjs', '--root', str(ROOT), '--python', py, node=True, outfile=True),
        ],
    }
    extracted = []
    for group, filename, ref in (
        ('commission', 'baseline-k36-store.js', '6f779f6113f15911c30687ec7130c2cc0f8662a1'),
        ('recovery', 'baseline-k23-store.js', 'edf1c1886aac09958caa9e4b304502cca44f6937'),
    ):
        if args.group == group:
            target = out / filename
            target.write_bytes(subprocess.check_output(['git', 'show', ref + ':assets/js/erp-store.js'], cwd=ROOT))
            extracted.append(target)
    results = []
    for name, command in groups[args.group]:
        start = time.monotonic()
        print('RUN ' + name, flush=True)
        try:
            run = subprocess.run(command, cwd=ROOT,
                env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONUTF8': '1', 'PYTHON': py},
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace', timeout=1100)
            log, code = run.stdout, run.returncode
            if name in ('payment-terms', 'unbilled-reminder') and code == 0:
                machine = json.loads(log)
                if machine.get('status') != 'PASS':
                    raise ValueError('Original machine result must be PASS')
                target = out / name
                target.mkdir(parents=True, exist_ok=True)
                (target / 'RESULT.json').write_text(json.dumps(machine, ensure_ascii=False, indent=2) + '\n')
        except subprocess.TimeoutExpired as error:
            log = error.stdout or ''
            if isinstance(log, bytes):
                log = log.decode('utf-8', errors='replace')
            log += '\nTIMEOUT after 1100 seconds\n'
            code = 124
        except Exception:
            log, code = traceback.format_exc(), 125
        (out / (name + '.log')).write_text(log, encoding='utf-8')
        item = {'name': name, 'passed': code == 0, 'exitCode': code,
                'seconds': round(time.monotonic() - start, 2), 'command': command}
        results.append(item)
        print(json.dumps(item), flush=True)
        if code:
            print('\n'.join(log.splitlines()[-35:]), flush=True)
    for target in extracted:
        target.unlink(missing_ok=True)
    report = {
        'schema': 'kushe-k38-isolated-acceptance-v1', 'group': args.group,
        'status': 'PASS' if all(item['passed'] for item in results) else 'FAIL',
        'baselineCommit': BASE,
        'headCommit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        'productionBusinessDataAccessed': False, 'productionDeployment': False,
        'historicalTestFilesModified': False, 'tests': results,
    }
    (out / 'SUITE_RESULT.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'group': args.group, 'status': report['status'], 'tests': len(results)}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

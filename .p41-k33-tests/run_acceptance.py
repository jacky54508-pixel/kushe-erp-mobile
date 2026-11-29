#!/usr/bin/env python3
"""K33 candidate gates: real planning APIs, real UI and unchanged related regressions."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--node-only', action='store_true')
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    tests = [
        ('retention-plans', ['node', '.p41-k33-tests/retention-plans.cjs', str(root)]),
        ('projection', ['node', '.p41-k31-tests/probe_print_projection.cjs', '--root', str(root), '--python', sys.executable, '--output', str(output / 'projection' / 'RESULT.json')]),
        ('unbilled-reminder', ['node', '.p41-k32-tests/unbilled-reminder.cjs', str(root)]),
        ('payment-terms', ['node', '.p41-k32-tests/payment-terms.cjs', str(root)]),
    ]
    if not args.node_only:
        tests.extend((name, [sys.executable, script, '--root', str(root), '--output', str(output / name)])
                     for name, script in (
                         ('retention-ui', '.p41-k33-tests/retention-ui.py'),
                         ('payment-ui', '.p41-k32-tests/payment-ui.py'),
                         ('receivables-ui', '.p41-k29-tests/receivables_ui.py'),
                         ('financial-regression', '.p41-k33-tests/financial_regression.py')))
    results = []
    for name, command in tests:
        print('RUN ' + name, flush=True)
        started = time.monotonic()
        try:
            result = subprocess.run(command, cwd=root,
                env={**os.environ, 'PYTHONDONTWRITEBYTECODE':'1', 'PYTHONUTF8':'1', 'PYTHON':sys.executable},
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace', timeout=600)
            log, code = result.stdout, result.returncode
        except subprocess.TimeoutExpired as error:
            log = error.stdout or b''
            if isinstance(log, bytes):
                log = log.decode('utf-8', errors='replace')
            log += '\nTIMEOUT after 600 seconds\n'
            code = 124
        if name in ('retention-plans', 'unbilled-reminder', 'payment-terms') and code == 0:
            try:
                machine = json.loads(log)
                if machine.get('status') != 'PASS':
                    raise ValueError('Suite machine result must be PASS')
                target = output / name
                target.mkdir(parents=True, exist_ok=True)
                (target / 'RESULT.json').write_text(json.dumps(machine, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            except ValueError as error:
                code = 1
                log += '\nInvalid machine report: ' + str(error) + '\n'
        (output / (name + '.log')).write_text(log, encoding='utf-8')
        item = {'name':name, 'passed':code == 0, 'exitCode':code,
                'seconds':round(time.monotonic() - started, 2), 'command':command}
        results.append(item)
        print(json.dumps(item), flush=True)
        if code:
            print('\n'.join(log.splitlines()[-32:]), flush=True)
    report = {'schema':'p41-k33-retention-candidate-suite-v1',
              'status':'PASS' if all(row['passed'] for row in results) else 'FAIL',
              'headCommit':subprocess.check_output(['git','rev-parse','HEAD'], cwd=root, text=True).strip(),
              'scope':'synthetic local profiles only; no production records or production database',
              'tests':results}
    (output / 'SUITE_RESULT.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'status':report['status'], 'passedSuites':sum(row['passed'] for row in results), 'totalSuites':len(results)}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

#!/usr/bin/env python3
"""Run exact-source K32 safety checks and the inherited real browser/PDF gates."""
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
        ('projection', ['node', '.p41-k31-tests/probe_print_projection.cjs', '--root', str(root), '--python', sys.executable, '--output', str(output / 'projection' / 'RESULT.json')]),
        ('unbilled-reminder', ['node', '.p41-k32-tests/unbilled-reminder.cjs', str(root)]),
        ('payment-terms', ['node', '.p41-k32-tests/payment-terms.cjs', str(root)]),
    ]
    if not args.node_only:
        tests += [(name, [sys.executable, '.p41-k32-tests/acceptance_successor.py', '--suite', name,
                         '--root', str(root), '--output', str(output / name)]) for name in ('adjusted', 'dense', 'quotations', 'assets')]
        tests += [('payment-ui', [sys.executable, '.p41-k32-tests/payment-ui.py', '--root', str(root), '--output', str(output / 'payment-ui')])]
    results = []
    for name, command in tests:
        print('RUN ' + name, flush=True)
        started = time.monotonic()
        try:
            result = subprocess.run(command, cwd=root,
                env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONUTF8': '1'},
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace', timeout=600)
            log, code = result.stdout, result.returncode
        except subprocess.TimeoutExpired as error:
            log = error.stdout or b''
            log = log.decode('utf-8', errors='replace') if isinstance(log, bytes) else log
            log += '\nTIMEOUT after 600 seconds\n'
            code = 124
        (output / (name + '.log')).write_text(log, encoding='utf-8')
        if name in ('unbilled-reminder', 'payment-terms') and code == 0:
            try:
                report = json.loads(log)
                target = output / name
                target.mkdir(parents=True, exist_ok=True)
                (target / 'RESULT.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
            except ValueError:
                code = 1
                log += '\nMachine report must be complete JSON.\n'
        item = {'name': name, 'passed': code == 0, 'exitCode': code,
                'seconds': round(time.monotonic() - started, 2), 'command': command}
        results.append(item)
        print(json.dumps(item), flush=True)
        if code:
            print('\n'.join(log.splitlines()[-30:]), flush=True)
    report = {'schema': 'k32-seals-collection-suite-v1', 'status': 'PASS' if all(row['passed'] for row in results) else 'FAIL',
        'headCommit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
        'productionDataTouched': False, 'databaseChanged': False, 'tests': results}
    (output / 'SUITE_RESULT.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'status': report['status'], 'passedSuites': sum(row['passed'] for row in results), 'totalSuites': len(results)}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

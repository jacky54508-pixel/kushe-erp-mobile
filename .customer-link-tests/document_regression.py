#!/usr/bin/env python3
"""Run all frozen document suites with one explicit in-memory version expectation.

The published quotation producer/caller now identify the customer-name release.
Only acceptance_assertions.VERSION is adapted before the unchanged successor is
imported. No assertion, fixture, baseline, PDF check or result is rewritten.
"""
import argparse
import hashlib
import importlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import traceback


ROOT = Path(__file__).resolve().parents[1]
FROZEN_BASE = '197c1561f4c8f0c3f4e665a0908be3f4482bba71'
PRIOR_VERSION = 'p41-k32-seals-collection-20261129-1'
# This is deliberately fixed, never inferred from the candidate's actual value.
CANDIDATE_VERSION = 'k63-customer-name-20261211'
SUITES = ('adjusted', 'dense', 'quotations', 'assets')
SUCCESSOR = '.p41-k32-tests/acceptance_successor.py'
FROZEN_PATHS = (
    '.p41-k32-tests', '.p41-k31-formal-tests', '.p41-k31-tests',
    '.p41-k30-tests', '.p41-k29-tests', '.p41-k28-tests',
    '.p41-k27-tests', '.p41-quote-tests', '.k38-tests/run_acceptance.py',
)


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def require_original_success(name, result):
    """Read each frozen reporter's success protocol without rewriting its result."""
    if not isinstance(result, dict):
        raise RuntimeError('Original machine report must be an object')
    if name != 'quotations':
        if result.get('status') != 'PASS':
            raise RuntimeError('Original machine report must independently be PASS')
        return
    # K27 keeps its publish gate BLOCKED even after all export checks pass.
    # Accept only its exact completed-test status, never a generic PASS or prefix.
    if (result.get('schema') != 'p41-k27-actual-quotation-export-route-v1' or
            result.get('status') != 'K27_ACTUAL_EXPORT_ROUTE_VERIFIED'):
        raise RuntimeError('Original quotation report schema or success status is invalid')
    tests, outcomes = result.get('tests'), result.get('caseOutcomes')
    expected_cases = (
        'baseline-real-ui-route', 'legacy-producer-note-omission',
        'route-actual', 'route-mixed', 'route-total', 'route-legacy',
        'route-manual', 'route-long', 'route-toolbar',
        'recovered-old-bridge', 'recovered-missing-bridge', 'recovered-incomplete-bridge',
        'blocked-network-failure', 'blocked-wrong-version', 'blocked-rendered-note-removal',
        'canceled-delayed-producer-reload', 'accepted-contract-spacing', 'unchanged-billing',
    )
    if (not isinstance(tests, list) or not tests or
            any(not isinstance(test, dict) or test.get('result') != 'PASS' for test in tests) or
            not isinstance(outcomes, list) or
            any(not isinstance(outcome, dict) or outcome.get('status') != 'VERIFIED' for outcome in outcomes) or
            tuple(outcome.get('name') for outcome in outcomes) != expected_cases or
            result.get('caseFailures') != [] or result.get('failure', 'MISSING') is not None or
            'completionFailure' in result or result.get('externalRequests') != []):
        raise RuntimeError('Original quotation assertions or complete case outcomes did not all pass')
    next_assertion = 1
    for outcome in outcomes:
        count = outcome.get('assertionsRecorded')
        if (type(outcome.get('firstAssertion')) is not int or outcome['firstAssertion'] != next_assertion or
                type(count) is not int or count <= 0):
            raise RuntimeError('Original quotation case assertion coverage is incomplete')
        next_assertion += count
    if (next_assertion != len(tests) or
            tests[-1].get('name') != 'all K27 browser requests stay on the synthetic asset allowlist'):
        raise RuntimeError('Original quotation completion assertion is missing or cases are truncated')


def frozen_sources(root):
    """Compare original test/fixture bytes to the pinned pre-change commit."""
    names = subprocess.check_output(
        ['git', 'ls-tree', '-r', '--name-only', '-z', FROZEN_BASE, '--', *FROZEN_PATHS],
        cwd=root).decode('utf-8').rstrip('\0').split('\0')
    if SUCCESSOR not in names or '.p41-k32-tests/acceptance_assertions.py' not in names:
        raise RuntimeError('Pinned original document suites are unavailable')
    result = {}
    for name in names:
        expected = subprocess.check_output(['git', 'show', FROZEN_BASE + ':' + name], cwd=root)
        actual = (root / name).read_bytes()
        if actual != expected:
            raise RuntimeError('Historical verification file changed: ' + name)
        result[name] = hashlib.sha256(actual).hexdigest()
    return result


def run_suite(root, output, name):
    output.mkdir(parents=True, exist_ok=True)
    evidence = {
        'schema': 'customer-link-document-version-adapter-v1',
        'suite': name, 'status': 'RUNNING', 'frozenBaseCommit': FROZEN_BASE,
        'entrypoint': SUCCESSOR,
        'onlyAdditionalAdaptation': {
            'module': 'acceptance_assertions', 'attribute': 'VERSION',
            'scope': 'in-memory only', 'from': PRIOR_VERSION, 'to': CANDIDATE_VERSION,
            'reason': 'Keep exact producer/caller/template version assertions for the explicitly versioned customer-name release.',
        },
        'additionalSourceTransforms': [],
        'historicalTestFilesModified': None,
        'productionDataTouched': False,
    }
    originals, assertions, successor = {}, None, None
    original_argv = sys.argv[:]
    code = 125
    try:
        if sys.flags.optimize:
            raise RuntimeError('Original assertions require Python without optimization')
        originals = frozen_sources(root)
        evidence['historicalSourceSha256'] = originals
        sys.dont_write_bytecode = True
        sys.path.insert(0, str(root / '.p41-k32-tests'))
        assertions = importlib.import_module('acceptance_assertions')
        if Path(assertions.__file__).resolve() != root / '.p41-k32-tests/acceptance_assertions.py':
            raise RuntimeError('Unexpected assertion module path')
        if assertions.VERSION != PRIOR_VERSION:
            raise RuntimeError('Original version expectation differs from the pinned release')
        assertions.VERSION = CANDIDATE_VERSION
        successor = importlib.import_module('acceptance_successor')
        if Path(successor.__file__).resolve() != root / SUCCESSOR or successor.VERSION != CANDIDATE_VERSION:
            raise RuntimeError('Unchanged successor did not import the explicit candidate version')
        sys.argv = [str(root / SUCCESSOR), '--root', str(root), '--suite', name,
                    '--output', str(output)]
        code = successor.main() or 0
        if code == 0:
            result = json.loads((output / 'RESULT.json').read_text(encoding='utf-8'))
            require_original_success(name, result)
            evidence['originalMachineResult'] = {'schema': result.get('schema'), 'status': result['status']}
    except Exception:
        evidence['failure'] = traceback.format_exc()
        print(evidence['failure'], flush=True)
        code = 125
    finally:
        sys.argv = original_argv
        if assertions is not None:
            assertions.VERSION = PRIOR_VERSION
        if successor is not None:
            successor.VERSION = PRIOR_VERSION
        try:
            if not originals:
                raise RuntimeError('Original-source verification did not complete')
            changed = [path for path, digest in originals.items()
                       if hashlib.sha256((root / path).read_bytes()).hexdigest() != digest]
            evidence['historicalTestFilesModified'] = bool(changed)
            if changed:
                evidence['changedHistoricalPaths'] = changed
                raise RuntimeError('Historical sources changed during suite execution')
            evidence['originalSourcesVerifiedBeforeAndAfter'] = True
        except Exception:
            evidence['sourceVerificationFailure'] = traceback.format_exc()
            print(evidence['sourceVerificationFailure'], flush=True)
            code = 125
        evidence['exitCode'] = code
        evidence['status'] = 'PASS' if code == 0 else 'FAIL'
        write_json(output / 'VERSION_ADAPTER.json', evidence)
    return code


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--suite', choices=SUITES,
                        help='Run one original suite in an isolated worker; default runs all four')
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if args.suite:
        return run_suite(root, output, args.suite)

    results = []
    for name in SUITES:
        command = [sys.executable, str(Path(__file__).resolve()), '--root', str(root),
                   '--suite', name, '--output', str(output / name)]
        print('RUN ' + name, flush=True)
        start = time.monotonic()
        try:
            run = subprocess.run(command, cwd=root,
                env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONUTF8': '1',
                     'PYTHONOPTIMIZE': '0', 'PYTHON': sys.executable},
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                encoding='utf-8', errors='replace', timeout=1100)
            log, code = run.stdout, run.returncode
        except subprocess.TimeoutExpired as error:
            log = error.stdout or ''
            if isinstance(log, bytes):
                log = log.decode('utf-8', errors='replace')
            log += '\nTIMEOUT after 1100 seconds\n'
            code = 124
        except Exception:
            log, code = traceback.format_exc(), 125
        adapter = None
        if code == 0:
            try:
                adapter = json.loads((output / name / 'VERSION_ADAPTER.json').read_text(encoding='utf-8'))
                original_result = json.loads((output / name / 'RESULT.json').read_text(encoding='utf-8'))
                if (adapter.get('status') != 'PASS' or adapter.get('exitCode') != 0 or
                        adapter.get('originalSourcesVerifiedBeforeAndAfter') is not True or
                        adapter.get('historicalTestFilesModified') is not False or
                        adapter.get('onlyAdditionalAdaptation', {}).get('to') != CANDIDATE_VERSION):
                    raise RuntimeError('Worker evidence and original result must both independently pass')
                require_original_success(name, original_result)
            except Exception:
                log += '\n' + traceback.format_exc()
                code = 125
        (output / (name + '.log')).write_text(log, encoding='utf-8')
        item = {'name': name, 'passed': code == 0, 'exitCode': code,
                'seconds': round(time.monotonic() - start, 2), 'command': command,
                'originalEntrypoint': SUCCESSOR,
                'originalSourcesVerifiedBeforeAndAfter': bool(adapter and adapter.get('originalSourcesVerifiedBeforeAndAfter'))}
        results.append(item)
        print(json.dumps(item), flush=True)
        if code:
            print('\n'.join(log.splitlines()[-35:]), flush=True)
    report = {
        'schema': 'kushe-customer-link-document-regression-v1', 'group': 'documents',
        'status': 'PASS' if all(item['passed'] for item in results) else 'FAIL',
        'frozenBaseCommit': FROZEN_BASE, 'candidateVersion': CANDIDATE_VERSION,
        'historicalExpectation': PRIOR_VERSION,
        'headCommit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
        'productionBusinessDataAccessed': False, 'productionDeployment': False,
        'historicalTestFilesModified': False if all(item['originalSourcesVerifiedBeforeAndAfter'] for item in results) else None,
        'tests': results,
    }
    write_json(output / 'SUITE_RESULT.json', report)
    print(json.dumps({'group': 'documents', 'status': report['status'], 'tests': len(results)}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

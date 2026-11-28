#!/usr/bin/env python3
"""K31 print-only successor boundary. Historical K30 guarantees remain frozen."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

BASE = 'fdc581d5c8ec36b7c41d33263e0f71ed37ba82bf'
VERSION = 'p41-k31-adjusted-billing-20261128-1'
RUNTIME = {'assets/js/' + name + '.js' for name in (
    'billing-adjustment-print', 'billing-print', 'billing-bundle-print',
    'external-billing-print', 'billing-groups', 'billing', 'billing-allowance-ui')}
RUNTIME |= {'index.html', 'billing-print.html', 'billing-bundle-print.html', 'external-billing-print.html'}
WORKFLOW = '.github/workflows/p41-k31-adjusted-billing.yml'
MANIFEST = '.p41-k31-tests/SOURCE_MANIFEST.json'
TEST_PREFIXES = ('.p33-4-tests/', '.p34-tests/', '.p35-tests/', '.p36-tests/',
    '.p39-inv1-tests/', '.p41-k24-tests/', '.p41-k25-tests/', '.p41-k26-tests/',
    '.p41-k27-tests/', '.p41-k28-tests/', '.p41-k29-tests/', '.p41-k30-tests/', '.p41-quote-tests/')


def git(root, *args):
    return subprocess.check_output(['git', *args], cwd=root)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--write-manifest', action='store_true')
    args = parser.parse_args()
    root = args.root.resolve()
    args.output.mkdir(parents=True, exist_ok=True)
    report = {'schema': 'k31-print-only-source-boundary-v1', 'baseCommit': BASE,
        'status': 'BLOCKED', 'productionDataTouched': False, 'checks': [],
        'historicalK30Gate': 'preserved unchanged; its old print-byte invariant applies to K30, not this explicit print-only successor'}

    def check(name, value, details=None):
        report['checks'].append({'name': name, 'passed': bool(value), 'details': details})
        if not value:
            raise AssertionError(name)

    try:
        report['headCommit'] = git(root, 'rev-parse', 'HEAD').decode().strip()
        check('published K30 is an ancestor', subprocess.run(['git', 'merge-base', '--is-ancestor', BASE, 'HEAD'], cwd=root).returncode == 0)
        changed = set(git(root, 'diff', '--name-only', BASE).decode().splitlines())
        changed |= set(git(root, 'ls-files', '--others', '--exclude-standard').decode().splitlines())
        changed.discard('')
        report['changedFiles'] = sorted(changed)
        check('only reviewed K31 print files and new acceptance files change', all(
            name in RUNTIME or name == WORKFLOW or name.startswith('.p41-k31-tests/') for name in changed))
        check('source contains no generated evidence, private records or bytecode', all(
            not any(part in name for part in ('/private/', '/artifacts/', '/results/', '/__pycache__/'))
            and not name.endswith(('.pyc', '.png', '.pdf', '.zip')) for name in changed))
        old_files = git(root, 'ls-tree', '-r', '--name-only', BASE).decode().splitlines()
        old_tests = [name for name in old_files if name.startswith(TEST_PREFIXES)]
        check('every historical test, fixture, assertion and source manifest is byte-identical', all(
            (root / name).read_bytes() == git(root, 'show', BASE + ':' + name) for name in old_tests))
        report['historicalTestFilesVerified'] = len(old_tests)
        check('K30 historical source gate remains intact', (root / '.p41-k30-tests/source_guard.py').read_bytes() == git(root, 'show', BASE + ':.p41-k30-tests/source_guard.py'))
        immutable = ['assets/js/erp-store.js', 'assets/js/cloud-sync.js',
            'assets/js/commission-agreement-ui.js', 'assets/js/commissions.js',
            'assets/js/payroll.js', 'assets/js/daily-draft-review.js']
        immutable += [name for name in old_files if name.startswith('supabase/')]
        check('Store, cloud, payroll, commission and every database file are byte-identical', all(
            (root / name).read_bytes() == git(root, 'show', BASE + ':' + name) for name in immutable))
        before = git(root, 'show', BASE + ':index.html').decode()
        after = (root / 'index.html').read_text()
        helper = re.compile(r'^\s*<script src="assets/js/billing-adjustment-print\.js\?v=' + re.escape(VERSION) + r'"></script>\r?\n', re.M)
        check('one helper reference is added to index', len(helper.findall(after)) == 1)
        after = helper.sub('', after)
        for name in ('billing-print', 'billing-bundle-print', 'billing-groups', 'billing', 'billing-allowance-ui'):
            pattern = r'(src="assets/js/' + re.escape(name) + r'\.js)\?v=[^"]+'
            before, count = re.subn(pattern, r'\1?VERSION', before)
            after, after_count = re.subn(pattern, r'\1?VERSION', after)
            check(name + ' retains one existing entry', count == after_count == 1)
        check('index changes only the helper reference and reviewed cache queries', before == after)
        files = {}
        for name in sorted((RUNTIME | changed) - {MANIFEST}):
            if (root / name).is_file():
                content = (root / name).read_bytes()
                files[name] = {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()}
        # Freeze the exact untouched engine used to evaluate the new print projections.
        for name in ('assets/js/erp-store.js', 'assets/js/cloud-sync.js'):
            content = (root / name).read_bytes()
            files[name] = {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()}
        manifest = {'baseCommit': BASE, 'files': dict(sorted(files.items()))}
        if args.write_manifest:
            (root / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        else:
            check('all tested bytes match the frozen K31 manifest', json.loads((root / MANIFEST).read_text()) == manifest)
        report['files'] = manifest['files']
        report['status'] = 'PASS'
    except Exception as error:
        report['error'] = {'type': type(error).__name__, 'message': str(error)}
    (args.output / 'SOURCE_SCOPE.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({key: report[key] for key in ('status', 'headCommit', 'historicalTestFilesVerified', 'error') if key in report}, ensure_ascii=False))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

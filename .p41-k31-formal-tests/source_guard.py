#!/usr/bin/env python3
"""Exact, print-presentation-only successor to the already verified K31 head."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

BASE = '99c2176c8eaf8a5fb1b5b0ba85250fa4962086a6'
PRODUCTION_BASE = 'fdc581d5c8ec36b7c41d33263e0f71ed37ba82bf'
VERSION = 'p41-k31-formal-documents-20261128-1'
RUNTIME = {'billing-print.html', 'billing-bundle-print.html',
           'assets/css/p41-k31-formal-documents.css'}
CACHE_ONLY = {'index.html', 'external-billing-print.html',
              'assets/js/billing-print.js', 'assets/js/billing-bundle-print.js',
              'assets/js/external-billing-print.js', 'assets/js/billing-groups.js', 'assets/js/quotations.js'}
PAGINATION_ASSET_GUARD = 'assets/js/p41-quote-pagination.js'
WORKFLOW = '.github/workflows/p41-k31-formal-documents.yml'
MANIFEST = '.p41-k31-formal-tests/SOURCE_MANIFEST.json'
PREFIX = '.p41-k31-formal-tests/'


def git(root, *args):
    return subprocess.check_output(['git', *args], cwd=root)


def cache_normalized(raw):
    for value in ('p41-k31-adjusted-billing-20261128-1', 'p41-k27-quote-export-20261127-4', VERSION):
        raw = raw.replace(value.encode(), b'@REVIEWED_DOCUMENT_CACHE@')
    return raw


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--write-manifest', action='store_true')
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    report = {'schema': 'k31-formal-presentation-source-boundary-v1', 'baseCommit': BASE,
              'productionBaseCommit': PRODUCTION_BASE, 'status': 'BLOCKED', 'checks': [],
              'productionDataTouched': False, 'databaseChanged': False}

    def check(name, passed, details=None):
        report['checks'].append({'name': name, 'passed': bool(passed), 'details': details})
        if not passed:
            raise AssertionError(name)

    try:
        report['headCommit'] = git(root, 'rev-parse', 'HEAD').decode().strip()
        check('verified K31 predecessor and released K30 are ancestors', all(
            subprocess.run(['git', 'merge-base', '--is-ancestor', value, 'HEAD'], cwd=root).returncode == 0
            for value in (BASE, PRODUCTION_BASE)))
        changed = set(git(root, 'diff', '--name-only', BASE).decode().splitlines())
        changed |= set(git(root, 'ls-files', '--others', '--exclude-standard').decode().splitlines())
        changed.discard('')
        report['changedFiles'] = sorted(changed)
        check('only explicit document presentation, cache literals and new gate files change', all(
            name in RUNTIME | CACHE_ONLY or name in (PAGINATION_ASSET_GUARD, WORKFLOW) or name.startswith(PREFIX) for name in changed), sorted(changed))
        check('candidate contains no user records or generated evidence', all(
            not any(part in name for part in ('/private/', '/artifacts/', '/results/', '/__pycache__/'))
            and not name.endswith(('.pyc', '.png', '.pdf', '.zip')) for name in changed))
        for name in sorted(CACHE_ONLY):
            before, after = git(root, 'show', BASE + ':' + name), (root / name).read_bytes()
            check(name + ': only reviewed cache version literals changed', cache_normalized(before) == cache_normalized(after))
        before = git(root, 'show', BASE + ':' + PAGINATION_ASSET_GUARD).decode()
        asset_edits = [
            ("    const originalLogo = head.querySelector('#formalCompanyLogo');\n", ''),
            ("      if (document.querySelectorAll('#formalCompanyLogo').length !== 1 || document.querySelectorAll('#formalCompanySeal').length !== 1 ||\n"
             "          document.getElementById('formalCompanyLogo') !== originalLogo || document.getElementById('formalCompanySeal') !== originalSeal) {",
             "      if (document.querySelectorAll('#formalCompanyLogo,.company-logo,.company-logo-frame').length !== 0 || document.querySelectorAll('#formalCompanySeal').length !== 1 ||\n"
             "          document.getElementById('formalCompanySeal') !== originalSeal) {")]
        for old, new in asset_edits:
            check('original quotation asset guard has one exact reviewed occurrence', before.count(old) == 1)
            before = before.replace(old, new, 1)
        check('quotation pagination changes only logo identity requirement to absence, retaining exact seal identity and every layout algorithm',
              before == (root / PAGINATION_ASSET_GUARD).read_text(encoding='utf-8'))
        old_files = git(root, 'ls-tree', '-r', '--name-only', BASE).decode().splitlines()
        historical = [name for name in old_files if name.startswith('.') and '-tests/' in name]
        check('all historical tests fixtures assertions manifests and old K31 workflow remain exact', all(
            (root / name).read_bytes() == git(root, 'show', BASE + ':' + name)
            for name in historical + ['.github/workflows/p41-k31-adjusted-billing.yml']))
        report['historicalTestFilesVerified'] = len(historical)
        immutable = ['assets/js/erp-store.js', 'assets/js/cloud-sync.js', 'assets/js/billing-adjustment-print.js',
            'assets/js/billing-allowance-ui.js', 'assets/js/billing.js', 'assets/js/commissions.js',
            'assets/js/commission-agreement-ui.js', 'assets/js/payroll.js', 'assets/js/daily-draft-review.js',
            'assets/css/p41-quote-pagination.css', 'enterprise/index.html']
        immutable += [name for name in old_files if name.startswith('supabase/')]
        check('business data engine, synchronization, allowance rules, payroll, saved company assets and all SQL remain exact', all(
            (root / name).read_bytes() == git(root, 'show', BASE + ':' + name) for name in immutable))
        for name in ('billing-print.html', 'billing-bundle-print.html'):
            content = (root / name).read_text(encoding='utf-8')
            check(name + ': loads exact formal CSS and removes only document logo requirement',
                  'assets/css/p41-k31-formal-documents.css?v=' + VERSION in content
                  and 'formalCompanyLogo' not in content and 'companyLogoAsset' not in content
                  and 'formalCompanySeal' in content and 'companySealAsset' in content)
        files = {}
        for name in sorted((RUNTIME | CACHE_ONLY | changed | set(immutable) | {PAGINATION_ASSET_GUARD}) - {MANIFEST}):
            raw = (root / name).read_bytes()
            files[name] = {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}
        manifest = {'baseCommit': BASE, 'productionBaseCommit': PRODUCTION_BASE, 'files': files}
        if args.write_manifest:
            (root / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        else:
            check('every tested source matches the frozen formal manifest', json.loads((root / MANIFEST).read_text(encoding='utf-8')) == manifest)
        report['files'] = files
        report['status'] = 'PASS'
    except Exception as error:
        report['error'] = {'type': type(error).__name__, 'message': str(error)}
    (output / 'SOURCE_SCOPE.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: report[key] for key in ('status', 'headCommit', 'historicalTestFilesVerified', 'error') if key in report}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

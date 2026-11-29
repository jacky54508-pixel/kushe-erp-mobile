#!/usr/bin/env python3
"""Freeze the explicit K32 presentation and future collection-input boundary."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

BASE = '6ea7380c8b90b1e12b12be2330389a925260682a'
VERSION = 'p41-k32-seals-collection-20261129-1'
PRINT = {'billing-print.html', 'billing-bundle-print.html',
         'assets/css/p41-k31-formal-documents.css', 'assets/css/p41-quote-pagination.css',
         'assets/js/p41-quote-pagination.js'}
COLLECTION = {'assets/js/erp-store.js', 'assets/js/dashboard.js', 'assets/js/billing.js',
              'assets/js/projects.js', 'assets/js/project-billing-defaults.js',
              'assets/css/project-billing-defaults.css'}
CACHE_ONLY = {'index.html', 'external-billing-print.html', 'assets/js/billing-print.js',
              'assets/js/billing-bundle-print.js', 'assets/js/external-billing-print.js',
              'assets/js/billing-groups.js', 'assets/js/quotations.js'}
WORKFLOW = '.github/workflows/p41-k32-seals-collection.yml'
MANIFEST = '.p41-k32-tests/SOURCE_MANIFEST.json'
PREFIX = '.p41-k32-tests/'
COLLECTION_EDIT = """    // K32 COLLECTION EDIT BEGIN: existing edit locks and all money/source math remain above.
    const previousCollection={dueDate:receivable.dueDate??billing.dueDate??'',paymentTerms:billing.paymentTerms??receivable.paymentTerms??''};
    if(hasOwn(values,'dueDate')||hasOwn(values,'paymentTerms')||(date!==String(billing.date||'')&&previousCollection.dueDate)){
      const requestedCollection={...previousCollection};
      for(const key of ['dueDate','paymentTerms'])if(hasOwn(values,key))requestedCollection[key]=values[key];
      const confirmedCollection=validateBillingCollection(requestedCollection,date);
      for(const key of ['dueDate','paymentTerms'])if(hasOwn(values,key)){billingChanges[key]=confirmedCollection[key];receivableChanges[key]=confirmedCollection[key];}
    }
    // K32 COLLECTION EDIT END.
"""


def git(root, *args):
    return subprocess.check_output(['git', *args], cwd=root)


def cache_normalized(raw):
    raw = re.sub(rb'(?<=[?&]v=)[A-Za-z0-9._-]+', b'@REVIEWED_ASSET_VERSION@', raw)
    raw = raw.replace(b'p41-k31-formal-documents-20261128-1', b'@REVIEWED_DOCUMENT_CACHE@')
    raw = raw.replace(VERSION.encode(), b'@REVIEWED_DOCUMENT_CACHE@')
    return raw


def mask_region(source, start, end, label):
    assert source.count(start) == source.count(end) == 1, 'Store boundary marker changed: ' + label
    left, right = source.index(start), source.index(end)
    assert left < right
    return source[:left] + '\n@K32_REVIEWED_' + label + '@\n' + source[right:]


def protected_store(source, candidate=False):
    if candidate:
        marker = '  // K32: optional collection terms are resolved only for a new draft or an\n'
        end = '  async function createBilling(values) {'
        assert source.count(marker) == source.count(end) == 1
        helper = source[source.index(marker):source.index(end)]
        assert not re.search(r'\b(?:persist|localStorage|sessionStorage|indexedDB|fetch)\b|\bstate\.', helper), 'Collection planning helpers must remain pure'
        source = source.replace(helper, '', 1)
        export_addition = 'calculateBilling, billingCollectionDefaults, planBillingCollection, nextBillingNumber'
        assert source.count(export_addition) == 1
        source = source.replace(export_addition, 'calculateBilling, nextBillingNumber', 1)
        assert source.count(COLLECTION_EDIT) == 1, 'Only exact reviewed collection-field validation/sync may be added to updateBilling'
        source = source.replace(COLLECTION_EDIT, '', 1)
    source = mask_region(source, '  function confirmedQuoteForProject(', '  function splitPerformanceAmount(', 'READONLY_UNBILLED_SOURCE')
    source = mask_region(source, '  async function createBilling(values) {', '  function billingReceivable(', 'EXPLICIT_NEW_BILLING')
    source = mask_region(source, '  function companyProjectDefaults(', '  function employeeUsage(', 'EXPLICIT_PROJECT_DEFAULTS')
    return source


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--write-manifest', action='store_true')
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    report = {'schema': 'k32-seals-collection-source-boundary-v1', 'baseCommit': BASE,
              'status': 'BLOCKED', 'checks': [], 'productionDataTouched': False, 'databaseChanged': False}

    def check(name, passed, details=None):
        report['checks'].append({'name': name, 'passed': bool(passed), 'details': details})
        if not passed:
            raise AssertionError(name)

    try:
        report['headCommit'] = git(root, 'rev-parse', 'HEAD').decode().strip()
        check('released and verified K31 is an ancestor', subprocess.run(
            ['git', 'merge-base', '--is-ancestor', BASE, 'HEAD'], cwd=root).returncode == 0)
        changed = set(git(root, 'diff', '--name-only', BASE).decode().splitlines())
        changed |= set(git(root, 'ls-files', '--others', '--exclude-standard').decode().splitlines())
        changed.discard('')
        report['changedFiles'] = sorted(changed)
        check('only requested seal layout, read-only reminder, future collection forms, cache literals and new gate change',
              all(name in PRINT | COLLECTION | CACHE_ONLY or name == WORKFLOW or name.startswith(PREFIX) for name in changed), sorted(changed))
        check('candidate excludes customer records, generated evidence and binary artifacts', all(
            not any(part in name for part in ('/private/', '/artifacts/', '/results/', '/__pycache__/'))
            and not name.endswith(('.pyc', '.png', '.pdf', '.zip', '.sqlite', '.db')) for name in changed))
        for name in sorted(CACHE_ONLY):
            before, after = git(root, 'show', BASE + ':' + name), (root / name).read_bytes()
            check(name + ': only document and asset cache version literals change', cache_normalized(before) == cache_normalized(after))
        old_files = git(root, 'ls-tree', '-r', '--name-only', BASE).decode().splitlines()
        historical = [name for name in old_files if name.startswith('.') and '-tests/' in name]
        workflows = [name for name in old_files if name.startswith('.github/workflows/')]
        check('every historical test, fixture, manifest and workflow remains byte-identical', all(
            (root / name).read_bytes() == git(root, 'show', BASE + ':' + name) for name in historical + workflows))
        report['historicalTestFilesVerified'] = len(historical)
        report['historicalWorkflowsVerified'] = len(workflows)
        before = git(root, 'show', BASE + ':assets/js/erp-store.js').decode()
        after = (root / 'assets/js/erp-store.js').read_text(encoding='utf-8')
        check('Store changes are limited to snapshot unbilled reader, pure collection planners, explicit new bill/project save and exact unlocked-bill collection validation',
              protected_store(before) == protected_store(after, True))
        report['protectedStoreMeaning'] = 'Load/normalization, historical corrections, existing bill update locks/money/source math, receipts, invoices, payroll, commissions, allowance ledger, persistence and sync APIs are byte-identical outside the enumerated regions. updateBilling admits only the exact recorded collection-field validation/sync block.'
        immutable = ['assets/js/cloud-sync.js', 'assets/js/billing-adjustment-print.js', 'assets/js/billing-allowance-ui.js',
                     'assets/js/commissions.js', 'assets/js/commission-agreement-ui.js', 'assets/js/payroll.js',
                     'assets/js/daily-draft-review.js', 'enterprise/index.html']
        immutable += [name for name in old_files if name.startswith('supabase/')]
        check('synchronization, allowance UI/projection, payroll/commission UI, original company assets and every SQL file stay exact',
              all((root / name).read_bytes() == git(root, 'show', BASE + ':' + name) for name in immutable))
        for name in ('billing-print.html', 'billing-bundle-print.html'):
            content = (root / name).read_text(encoding='utf-8')
            check(name + ': no logo dependency and original seal with date selector remain',
                  'formalCompanyLogo' not in content and 'companyLogoAsset' not in content
                  and 'formalCompanySeal' in content and 'companySealAsset' in content
                  and 'p41-document-sign-date' in content)
        files = {}
        for name in sorted((PRINT | COLLECTION | CACHE_ONLY | changed | set(immutable)) - {MANIFEST}):
            raw = (root / name).read_bytes()
            files[name] = {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}
        manifest = {'baseCommit': BASE, 'version': VERSION, 'files': files}
        if args.write_manifest:
            (root / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        else:
            check('every tested candidate source matches the frozen manifest', json.loads((root / MANIFEST).read_text(encoding='utf-8')) == manifest)
        report['files'] = files
        report['status'] = 'PASS'
    except Exception as error:
        report['error'] = {'type': type(error).__name__, 'message': str(error)}
    (output / 'SOURCE_SCOPE.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: report[key] for key in ('status', 'headCommit', 'historicalTestFilesVerified', 'error') if key in report}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

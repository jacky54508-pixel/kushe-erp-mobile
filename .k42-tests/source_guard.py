#!/usr/bin/env python3
"""Bound K42 to search, read-only navigation and quotation column presentation."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '3459e4bb97138743f6b35935d4c9fba8c0040f7a'
TREE = 'a4895190f34460466d29fdf5dde5ea7002f0a685'
MODULES = ('app', 'billing', 'invoices', 'materials', 'payables', 'projects', 'quotations')
PRODUCT = {'index.html', *('assets/js/' + name + '.js' for name in MODULES)}
NEW_HELPER = 'assets/js/search-input.js'
UI_BLOCKS = {
    'app': {'renderRoute', 'searchItems', 'setupSearch'},
    'billing': {'bindImeSafeSearch', 'activateBilling', 'deactivateBilling', 'activateReceivables'},
    'invoices': {'visibleRows', 'render', 'deactivate'},
    'materials': {'bindSearch', 'render'},
    'payables': {'bindImeSafeSearch', 'bindListEvents', 'deactivate'},
    'projects': {'bindImeSafeSearch', 'renderCustomerManager', 'deactivate'},
    'quotations': {'bindImeSafeSearch', 'lineMarkup', 'openEditor', 'deactivate'},
}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def original(path):
    return git('show', BASE + ':' + path).decode()


def functions(text):
    # These legacy files consistently delimit module functions at two spaces.
    # Ignore only the newly reviewed view-close handle, not any function body.
    text = text.replace('  let closeSearchDocument=null;\n', '')
    starts = list(re.finditer(r'^  (?:async )?function ([\w$]+)\(', text, re.M))
    found = {}
    for index, match in enumerate(starts):
        end = starts[index + 1].start() if index + 1 < len(starts) else len(text)
        if index + 1 == len(starts):
            export = re.search(r'^  window\.', text[match.start():], re.M)
            if export:
                end = match.start() + export.start()
        found[match.group(1)] = text[match.start():end].strip()
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    checks = []

    def check(name, passed, details=None):
        checks.append({'name': name, 'passed': bool(passed),
                       **({'details': details} if details is not None else {})})

    check('source base is the accepted K41 tree',
          git('rev-parse', BASE + '^{tree}').decode().strip() == TREE)
    entries = [line.split('\t', 1) for line in git('ls-tree', '-r', BASE).decode().splitlines()]
    changed = []
    originals = set()
    for metadata, path in entries:
        mode, kind, sha = metadata.split()
        originals.add(path)
        file = ROOT / path
        check('original file exists unchanged in type and mode: ' + path,
              kind == 'blob' and file.is_file() and not file.is_symlink()
              and bool(file.stat().st_mode & 0o111) == (mode == '100755'))
        if file.is_file() and git('hash-object', path).decode().strip() != sha:
            changed.append(path)
    check('exactly eight reviewed UI/index files differ', set(changed) == PRODUCT, changed)
    check('all 311 other original files remain byte-identical', len(entries) == 319 and len(changed) == 8)
    files = set(git('ls-files', '--cached', '--others', '--exclude-standard').decode().splitlines())
    added = files - originals
    check('new files are only the search helper and isolated K42 QA',
          NEW_HELPER in added and all(path == NEW_HELPER or path.startswith('.k42-tests/')
          or path == '.github/workflows/k42-search-navigation.yml' for path in added), sorted(added))
    hashes = {}
    for module in MODULES:
        path = 'assets/js/' + module + '.js'
        old, new = original(path), (ROOT / path).read_text()
        hashes[path] = hashlib.sha256(new.encode()).hexdigest()
        before, after = functions(old), functions(new)
        check(module + ' retains every original module function', set(before) <= set(after))
        check(module + ' adds only the reviewed read-only document view function',
              set(after) - set(before) == ({'openSearchDocument'} if module == 'billing' else set()))
        for name in sorted(set(before) - UI_BLOCKS[module]):
            check(module + ' protected original function: ' + name, before[name] == after.get(name))
        # UI additions may project existing values, but cannot add writer calls.
        calls = lambda source: Counter(re.findall(r'\bstore\.([\w$]+)\s*\(', source))
        old_calls, new_calls = calls(old), calls(new)
        for method in sorted(set(old_calls) | set(new_calls)):
            if method not in {'getState', 'num'}:
                check(module + ' preserves original Store call count: ' + method,
                      old_calls[method] == new_calls[method])

    old, new = original('assets/js/app.js'), (ROOT / 'assets/js/app.js').read_text()
    route = functions(new)['renderRoute']
    for name in ('Billing', 'Receivables'):
        route = route.replace('window.Kushe' + name + '?.activate({searchTargetId:options.searchTargetId,onSearchClose:options.onSearchClose})',
                              'window.Kushe' + name + '?.activate()')
    check('existing navigation and permission gates change only by forwarding read-only options',
          route == functions(old)['renderRoute'])

    old, new = original('assets/js/quotations.js'), (ROOT / 'assets/js/quotations.js').read_text()
    for prefix in ('const collect=', 'const calc=', 'const syncLumpSumFromLines=',
                   'const syncLumpSumLine=', 'const applyPrice=', 'const bindLines=', 'form.onsubmit='):
        lines = lambda source: [line for line in source.splitlines() if line.strip().startswith(prefix)]
        before, after = lines(old), lines(new)
        check('quotation original calculation or save handler remains exact: ' + prefix,
              len(before) > 0 and before == after)

    helper = (ROOT / NEW_HELPER).read_text()
    check('shared input helper has no transport or business storage API',
          not re.search(r'localStorage|sessionStorage|indexedDB|\bfetch\s*\(|XMLHttpRequest|KuSheERPStore', helper))
    view = functions((ROOT / 'assets/js/billing.js').read_text())['openSearchDocument']
    check('new document view has no editable form or writer API',
          not re.search(r'<form|<input|<select|<textarea|\bstore\.(?:save|add|update|delete|remove|commit|record|create|set|receive|pay|restore|import)\w*\s*\(', view))
    check('new document view requires a unique exact identifier',
          'String(row.id)===String(id)' in view and 'matches.length!==1' in view)
    check('new document view enforces view access and uses existing projections',
          'canView?.(kind)' in view and 'buildBillingPresentation(source,state)' in view
          and 'receivableView(source,state)' in view and 'receivableDetailSummary(' in view)

    old, new = original('index.html'), (ROOT / 'index.html').read_text()
    script = '  <script src="assets/js/search-input.js?v=k42-search-navigation-20261203-1"></script>\n'
    check('one shared helper is loaded before all consumers', new.count(script) == 1
          and all(new.index('assets/js/search-input.js?') < new.index('assets/js/' + name + '.js?') for name in MODULES))
    new = new.replace(script, '')
    for module in MODULES:
        pattern = r'assets/js/' + module + r'\.js\?v=[^"<>]+'
        old, old_count = re.subn(pattern, 'assets/js/' + module + '.js?UI_CACHE', old)
        new, new_count = re.subn(pattern, 'assets/js/' + module + '.js?UI_CACHE', new)
        check(module + ' has exactly one updated entry script reference', old_count == new_count == 1)
    check('index changes only the helper and reviewed UI cache versions', old == new)
    workflow = (ROOT / '.github/workflows/k42-search-navigation.yml').read_text()
    check('candidate workflow has read-only contents and no production authority',
          'permissions:\n  contents: read\n' in workflow
          and not re.search(r'secrets\.|pages:|id-token:|supabase|workflow_dispatch|pull_request_target', workflow, re.I))
    check('candidate workflow is restricted to its isolated branch',
          'branches: [codex/k42-search-navigation-20261203]' in workflow)
    passed = sum(c['passed'] for c in checks)
    report = {'schema': 'k42-source-boundary-v1', 'status': 'PASS' if passed == len(checks) else 'FAIL',
              'baseCommit': BASE, 'baseTree': TREE, 'headCommit': git('rev-parse', 'HEAD').decode().strip(),
              'productionDataTouched': False, 'changedOriginalFiles': changed,
              'addedFiles': sorted(added), 'sourceSha256': hashes,
              'passCount': passed, 'failCount': len(checks) - passed, 'checks': checks}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({k: report[k] for k in ('status', 'passCount', 'failCount', 'changedOriginalFiles')}))
    for item in checks:
        if not item['passed']:
            print('FAIL', item['name'], item.get('details', ''))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

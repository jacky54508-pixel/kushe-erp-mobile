#!/usr/bin/env python3
"""Freeze every accepted K42 byte except one new stylesheet link."""
import argparse
import ast
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '0ccaeea2eb6c4aa6f28a9f9c2fb6c673b93e9048'
BASE_TREE = '4609410a2f41595b37a251193ca253cc7aba48eb'
CSS = 'assets/css/billing-list-k43.css'
WORKFLOW = '.github/workflows/k43-billing-responsive.yml'
ADDITIONS = {CSS, WORKFLOW, '.k43-tests/billing_ui.py',
             '.k43-tests/source_guard.py', '.k43-tests/verify_reports.py'}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def blob_sha(data):
    return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = {'schema': 'k43-source-boundary-v1', 'baseCommit': BASE,
              'headCommit': git('rev-parse', 'HEAD').decode().strip(), 'checks': []}

    def check(name, condition, details=None):
        entry = {'name': name, 'passed': bool(condition)}
        if details is not None:
            entry['details'] = details
        report['checks'].append(entry)

    check('exact accepted K42 tree is pinned', git('rev-parse', BASE+'^{tree}').decode().strip() == BASE_TREE)
    baseline = {}
    for entry in git('ls-tree', '-r', '-z', BASE).split(b'\0'):
        if entry:
            metadata, path = entry.split(b'\t')
            mode, kind, sha = metadata.decode().split()
            baseline[path.decode()] = {'mode': mode, 'kind': kind, 'blob': sha}
    paths = set(p.decode() for p in git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split(b'\0') if p)
    changed = []
    missing = []
    for path, entry in baseline.items():
        local = ROOT/path
        if not local.is_file():
            missing.append(path)
            continue
        mode = '100755' if local.stat().st_mode & 0o111 else '100644'
        if blob_sha(local.read_bytes()) != entry['blob'] or mode != entry['mode']:
            changed.append(path)
    added = paths-set(baseline)
    check('no accepted source or original test is removed', not missing, missing)
    check('only the accepted index changes among all original files', changed == ['index.html'], changed)
    check('new files are only the scoped stylesheet and candidate QA', added == ADDITIONS, sorted(added))
    original = git('show', BASE+':index.html').decode()
    index = (ROOT/'index.html').read_text()
    link = r'^\s*<link rel="stylesheet" href="assets/css/billing-list-k43\.css\?v=k43-billing-responsive-20261204-1"\s*/?>\n'
    without_link, count = re.subn(link, '', index, flags=re.M)
    check('index differs by exactly the one versioned stylesheet link', count == 1 and without_link == original)
    check('original script order and references remain exact',
          re.findall(r'<script\b[^>]*>.*?</script>', index, re.S) ==
          re.findall(r'<script\b[^>]*>.*?</script>', original, re.S))
    css = (ROOT/CSS).read_text()
    clean = re.sub(r'/\*.*?\*/', '', css, flags=re.S).strip()
    check('stylesheet changes screen presentation only above the existing mobile breakpoint',
          clean.startswith('@media screen and (min-width: 821px) {') and clean.endswith('}'))
    preludes = [m.group(1).strip() for m in re.finditer(r'([^{}]+)\{', clean)]
    check('every rule remains in the direct billing-list scope', all(
          p.startswith('@media screen and (min-width: 821px)') or
          p.startswith('@container k43-billing-list ') or
          p.startswith('#appShell #billingsApp > .billing-desktop-list > .commission-table-wrap')
          for p in preludes))
    check('no new external resource, script, data access, scale trick, or scrollbar hiding', not re.search(
          r'@import|@font-face|url\s*\(|javascript:|localStorage|indexedDB|supabase|erp-global-hscroll|zoom\s*:|scale\s*\(',
          clean, re.I))
    check('all thirteen native columns have explicit placement without DOM modification',
          all('td:nth-child('+str(n)+')' in clean for n in range(1, 14)))
    check('original hidden detail rows remain explicitly hidden',
          'tr[hidden] { display: none !important; }' in clean)
    workflow = (ROOT/WORKFLOW).read_text()
    check('candidate workflow runs only on the isolated K43 branch',
          'branches: [codex/k43-billing-responsive-20261204]' in workflow and
          not re.search(r'workflow_dispatch|pull_request|pull_request_target|branches:\s*\[.*\b(main|Beta)\b', workflow))
    check('candidate workflow has read-only repository permission and no deployment or credentials',
          'permissions:\n  contents: read' in workflow and 'persist-credentials: false' in workflow and
          not re.search(r'secrets\.|contents:\s*write|id-token:|pages:\s*write|environment:|deploy|supabase', workflow, re.I))
    check('candidate workflow pins browser and immutable K42 navigation regression',
          'playwright==1.57.0' in workflow and '.k42-tests/navigation_invoices_ui.py' in workflow and
          '.k42-tests/source_guard.py' not in workflow and BASE in workflow)
    for path in sorted((ROOT/'.k43-tests').glob('*.py')):
        ast.parse(path.read_text(), filename=str(path))
    check('all new Python QA files parse', True)
    report['sourceSha256'] = {p: hashlib.sha256((ROOT/p).read_bytes()).hexdigest()
                              for p in sorted({'index.html', *ADDITIONS})}
    report['originalFileCount'] = len(baseline)
    report['unchangedOriginalFiles'] = len(baseline)-len(changed)-len(missing)
    report['changedOriginalFiles'] = changed
    report['addedFiles'] = sorted(added)
    report['passCount'] = sum(c['passed'] for c in report['checks'])
    report['failCount'] = len(report['checks'])-report['passCount']
    report['status'] = 'PASS' if not report['failCount'] else 'FAIL'
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())

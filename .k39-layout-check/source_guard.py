#!/usr/bin/env python3
"""Prove K39 only adds screen CSS, its links and isolated review tools.

No ERP execution, user profile, credentials, backup or database is used here.
The reference defaults to the user's accepted K38.1 release, not an older draft.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = '9507478842b2ca94887212c4b694812072c7b64c'
STYLES = (
    'assets/css/layout-foundation-k39.css',
    'assets/css/layout-finance-k39.css',
    'assets/css/layout-modules-k39.css',
)
ADDITIONS = set(STYLES) | {
    '.github/workflows/k39-layout-consistency.yml',
    '.k39-layout-check/audit_layout.py',
    '.k39-layout-check/layout_fixture.py',
    '.k39-layout-check/source_guard.py',
    '.k39-layout-check/README.md',
}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def blob_id(raw):
    return hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()


def screen_rules(text):
    """Inspect each complete top-level block; CSSOM is also checked in Chromium."""
    clean = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
    clean = re.sub(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'', '""', clean)
    blocks, start, level = [], 0, 0
    for i, char in enumerate(clean):
        if char == '{':
            if level == 0:
                prelude = clean[start:i].strip()
                if not re.match(r'^@media\s+screen(?:\s|$)', prelude):
                    raise AssertionError('Non-screen top-level CSS: ' + prelude[:100])
                blocks.append(prelude)
            level += 1
        elif char == '}':
            level -= 1
            if level < 0:
                raise AssertionError('Unbalanced CSS')
            if level == 0:
                start = i + 1
    assert level == 0 and not clean[start:].strip() and blocks, 'Invalid or empty CSS'
    assert not re.search(r'@import\b|url\s*\(', clean, re.I), 'Unexpected CSS resource'
    return blocks


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--git-base', default=BASE)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    checks = []

    def check(name, passed, details=None):
        checks.append({'name': name, 'passed': bool(passed), 'details': details})

    original = {}
    for record in git('ls-tree', '-rz', args.git_base).split(b'\0'):
        if not record:
            continue
        metadata, path = record.split(b'\t', 1)
        mode, kind, sha = metadata.decode().split()
        if kind == 'blob':
            original[path.decode()] = {'mode': mode, 'sha': sha}
    check('Accepted K38.1 tree has 297 source files', len(original) == 297, len(original))
    unchanged = []
    for path, item in original.items():
        if path == 'index.html':
            continue
        file = ROOT / path
        same = file.is_file() and blob_id(file.read_bytes()) == item['sha']
        check('Original source unchanged: ' + path, same)
        if same:
            unchanged.append(path)
    before = git('show', args.git_base + ':index.html').decode()
    after = (ROOT / 'index.html').read_text()
    pattern = r'  <!-- K39 SCREEN LAYOUT BEGIN -->\n.*?  <!-- K39 SCREEN LAYOUT END -->\n'
    replacement, count = re.subn(pattern, '', after, flags=re.S)
    check('Index differs only by the three K39 CSS links', count == 1 and replacement == before)
    for path in STYLES:
        expected = '<link rel="stylesheet" href="' + path + '?v=k39-1-20261203">'
        check('One versioned stylesheet link: ' + path, after.count(expected) == 1)
        try:
            media = screen_rules((ROOT / path).read_text())
            check('Only screen-scoped CSS: ' + path, True, media)
        except Exception as error:
            check('Only screen-scoped CSS: ' + path, False, str(error))
    current = {
        p.relative_to(ROOT).as_posix()
        for p in ROOT.rglob('*') if p.is_file()
        and '.git' not in p.parts and '__pycache__' not in p.parts
    }
    unexpected = sorted(current - set(original) - ADDITIONS)
    check('No unexpected files, data files or deployment changes', not unexpected, unexpected)
    check('Every reviewed addition is present', ADDITIONS <= current, sorted(ADDITIONS - current))
    application = sorted(p for p in original if p.startswith('assets/js/') and p.endswith('.js'))
    result = {
        'schema': 'kushe-k39-source-scope-v1',
        'status': 'PASS' if all(c['passed'] for c in checks) else 'FAIL',
        'acceptedRelease': BASE,
        'gitBaseUsed': args.git_base,
        'headCommit': git('rev-parse', 'HEAD').decode().strip(),
        'originalFileCount': len(original),
        'originalUnchangedFileCount': len(unchanged),
        'applicationJavascriptFiles': application,
        'allApplicationJavascriptUnchanged': all(p in unchanged for p in application),
        'historicalTestsUnchanged': all(p in unchanged for p in original if p.startswith(('.p', '.k38'))),
        'originalPrintAndAuthSourcesUnchanged': all(p in unchanged for p in original if p != 'index.html'),
        'productionBusinessDataAccessed': False,
        'publicChanges': ['index.html', *STYLES],
        'isolatedReviewFiles': sorted(ADDITIONS - set(STYLES)),
        'passCount': sum(c['passed'] for c in checks),
        'failCount': sum(not c['passed'] for c in checks),
        'checks': checks,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({k: result[k] for k in ['status', 'originalFileCount',
        'originalUnchangedFileCount', 'allApplicationJavascriptUnchanged', 'passCount', 'failCount']}))
    for item in checks:
        if not item['passed']:
            print('FAIL', item['name'], item['details'])
    return 0 if result['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
